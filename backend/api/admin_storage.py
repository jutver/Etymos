"""
Admin Storage Management deletion endpoint (014-admin-storage):

    POST /api/admin/storage/delete

Why deletion goes through FastAPI with service_role:
  1. Supabase Storage blocks direct SQL DELETE on storage.objects, and removing
     admin SELECT RLS on the private `documents` bucket (FR-005 privacy) prevents
     browser-direct Storage removal by admins.
  2. Deleting Documents also cancels pending background PDF retry uploads and
     cleans local fallback / marker-preview files on disk.
  3. Parent linked-record tables are stamped via service_role RPC
     `admin_storage_mark_files_deleted` ONLY after binary removal succeeds (or
     when the object is already missing), avoiding duplicate trigger rows and
     writing one concise `storage.files_deleted` entry to `admin_action_log`
     without ever touching document body content.
"""
from __future__ import annotations

import logging
import re
from typing import Any, Callable, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator

from admin_log import record_admin_action
from admin_ops import require_admin
from auth import AuthedUser
from supabase_client import get_client

logger = logging.getLogger("api.admin_storage")
router = APIRouter()

ALLOWED_BUCKETS = (
    "documents",
    "student-verification",
    "support-attachments",
    "feedback-uploads",
    "announcement-images",
)
StorageBucketId = Literal[
    "documents",
    "student-verification",
    "support-attachments",
    "feedback-uploads",
    "announcement-images",
]

BUCKET_TO_CATEGORY: dict[str, str] = {
    "documents": "documents",
    "student-verification": "verification",
    "support-attachments": "support",
    "feedback-uploads": "feedback",
    "announcement-images": "announcements",
}

_DOC_PDF_RE = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/"
    r"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.pdf$",
    re.IGNORECASE,
)

REMOVE_CHUNK_SIZE = 100
AUDIT_FILES_CAP = 50

_document_cleanup_hook: Optional[Callable[[str], None]] = None


def set_document_cleanup_hook(fn: Optional[Callable[[str], None]]) -> None:
    """Register app-level local cleanup for deleted Document PDFs (queue + disk)."""
    global _document_cleanup_hook
    _document_cleanup_hook = fn


def _cleanup_local_document_artifacts(storage_path: str) -> None:
    m = _DOC_PDF_RE.match(storage_path)
    if not m:
        return
    report_id = m.group(1)
    if _document_cleanup_hook is None:
        return
    try:
        _document_cleanup_hook(report_id)
    except Exception:
        logger.warning("Best-effort local document cleanup failed for %s", report_id, exc_info=True)


def _format_bytes(size_bytes: int) -> str:
    if size_bytes <= 0:
        return "0 B"
    units = ("B", "KB", "MB", "GB", "TB")
    val = float(size_bytes)
    idx = 0
    while val >= 1024.0 and idx < len(units) - 1:
        val /= 1024.0
        idx += 1
    if idx == 0:
        return f"{int(round(val))} B"
    decimals = 0 if val >= 100 else (1 if val >= 10 else 2)
    text = f"{val:.{decimals}f}".rstrip("0").rstrip(".")
    return f"{text} {units[idx]}"


class StorageDeleteTarget(BaseModel):
    bucket_id: StorageBucketId
    storage_path: str = Field(..., min_length=1, max_length=1024)

    @field_validator("storage_path")
    @classmethod
    def _validate_storage_path(cls, value: str) -> str:
        if not value or not value.strip():
            raise ValueError("storage_path must not be empty.")
        if value.startswith("/"):
            raise ValueError("storage_path must not start with '/'.")
        if ".." in value or "\\" in value:
            raise ValueError("storage_path must not contain traversal segments or backslashes.")
        return value


class StorageDeleteRequest(BaseModel):
    files: List[StorageDeleteTarget] = Field(..., min_length=1, max_length=200)


def _remove_bucket_paths(client: Any, bucket_id: str, paths: list[str]) -> tuple[list[str], list[tuple[str, str]]]:
    """Remove paths from one Storage bucket in chunks of 100 with per-item fallback on error."""
    succeeded: list[str] = []
    failed: list[tuple[str, str]] = []
    bucket_api = client.storage.from_(bucket_id)

    for start in range(0, len(paths), REMOVE_CHUNK_SIZE):
        chunk = paths[start : start + REMOVE_CHUNK_SIZE]
        try:
            bucket_api.remove(chunk)
            succeeded.extend(chunk)
        except Exception as chunk_exc:
            if len(chunk) == 1:
                failed.append((chunk[0], str(chunk_exc) or "Storage removal failed."))
                continue
            logger.warning(
                "Batch storage removal failed for bucket=%s (%d items); retrying individually: %s",
                bucket_id,
                len(chunk),
                chunk_exc,
            )
            for single in chunk:
                try:
                    bucket_api.remove([single])
                    succeeded.append(single)
                except Exception as item_exc:
                    failed.append((single, str(item_exc) or "Storage removal failed."))

    return succeeded, failed


@router.post("/api/admin/storage/delete")
def delete_storage_files(
    body: StorageDeleteRequest,
    user: AuthedUser = Depends(require_admin),
) -> dict[str, Any]:
    client = get_client()
    if client is None:
        raise HTTPException(status_code=503, detail="Supabase service client is not configured.")

    # Deduplicate while preserving request order
    seen: set[tuple[str, str]] = set()
    unique_items: list[dict[str, str]] = []
    for target in body.files:
        key = (target.bucket_id, target.storage_path)
        if key in seen:
            continue
        seen.add(key)
        unique_items.append({"bucket_id": target.bucket_id, "storage_path": target.storage_path})

    # Resolve current existence & metadata via service_role RPC (no document body text)
    try:
        resolved_resp = client.rpc("admin_storage_resolve_targets", {"p_items": unique_items}).execute()
        resolved_rows = resolved_resp.data if isinstance(resolved_resp.data, list) else []
    except Exception as exc:
        logger.exception("admin_storage_resolve_targets RPC failed")
        raise HTTPException(status_code=500, detail=f"Failed to resolve storage targets: {exc}")

    meta_by_key: dict[tuple[str, str], dict[str, Any]] = {}
    for row in resolved_rows:
        if isinstance(row, dict) and row.get("bucket_id") and row.get("storage_path"):
            meta_by_key[(row["bucket_id"], row["storage_path"])] = row

    already_missing: list[dict[str, str]] = []
    by_bucket: dict[str, list[str]] = {}
    for item in unique_items:
        key = (item["bucket_id"], item["storage_path"])
        meta = meta_by_key.get(key)
        if meta is not None and not meta.get("exists", False):
            already_missing.append(item)
        else:
            by_bucket.setdefault(item["bucket_id"], []).append(item["storage_path"])

    deleted: list[dict[str, str]] = []
    failed: list[dict[str, str]] = []

    for bucket_id, paths in by_bucket.items():
        ok_paths, err_paths = _remove_bucket_paths(client, bucket_id, paths)
        for path in ok_paths:
            deleted.append({"bucket_id": bucket_id, "storage_path": path})
        for path, reason in err_paths:
            failed.append({"bucket_id": bucket_id, "storage_path": path, "reason": reason})

    # Clean up local PDF retry queue / fallback / marker previews for deleted or already-missing documents
    confirmed_items = [*deleted, *already_missing]
    for item in confirmed_items:
        if item["bucket_id"] == "documents":
            _cleanup_local_document_artifacts(item["storage_path"])

    # Stamp linked parent records ONLY for confirmed removed or already-missing files (never failed)
    if confirmed_items:
        try:
            client.rpc(
                "admin_storage_mark_files_deleted",
                {"p_actor_id": user.user_id, "p_items": confirmed_items},
            ).execute()
        except Exception:
            logger.exception("admin_storage_mark_files_deleted failed for %d items", len(confirmed_items))

    # Compute reclaimed bytes and write one concise audit log entry when deleted_count > 0
    deleted_meta: list[dict[str, Any]] = []
    bytes_reclaimed = 0
    for item in deleted:
        key = (item["bucket_id"], item["storage_path"])
        meta = meta_by_key.get(key) or {}
        size_bytes = int(meta.get("size_bytes") or 0)
        bytes_reclaimed += max(0, size_bytes)
        deleted_meta.append(
            {
                "bucket_id": item["bucket_id"],
                "storage_path": item["storage_path"],
                "category": meta.get("category") or BUCKET_TO_CATEGORY.get(item["bucket_id"], item["bucket_id"]),
                "display_name": meta.get("display_name") or item["storage_path"].rsplit("/", 1)[-1],
                "size_bytes": max(0, size_bytes),
                "owner_id": meta.get("owner_id"),
                "owner_email": meta.get("owner_email"),
            }
        )

    if deleted_meta:
        owner_ids = {m["owner_id"] for m in deleted_meta if m.get("owner_id")}
        all_same_owner = (
            len(owner_ids) == 1
            and all(m.get("owner_id") is not None for m in deleted_meta)
        )
        target_user_id = next(iter(owner_ids)) if all_same_owner else None

        if len(deleted_meta) == 1:
            one = deleted_meta[0]
            summary = f"{one['display_name']} ({_format_bytes(one['size_bytes'])})"
            target_id = one["storage_path"]
        else:
            summary = f"{len(deleted_meta)} files ({_format_bytes(bytes_reclaimed)})"
            target_id = None

        categories = sorted({m["category"] for m in deleted_meta})
        omitted = max(0, len(deleted_meta) - AUDIT_FILES_CAP)

        record_admin_action(
            user.user_id,
            "storage.files_deleted",
            target_table="storage",
            target_id=target_id,
            target_user_id=target_user_id,
            summary=summary,
            metadata={
                "deleted_count": len(deleted_meta),
                "already_missing_count": len(already_missing),
                "bytes_reclaimed": bytes_reclaimed,
                "categories": categories,
                "files": deleted_meta[:AUDIT_FILES_CAP],
                "files_truncated": omitted > 0,
                "omitted_file_count": omitted,
            },
        )

    return {
        "deleted_count": len(deleted),
        "already_missing_count": len(already_missing),
        "failed_count": len(failed),
        "bytes_reclaimed": bytes_reclaimed,
        "deleted": deleted,
        "already_missing": already_missing,
        "failed": failed,
    }
