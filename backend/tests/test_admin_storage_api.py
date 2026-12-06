"""
FastAPI privacy & admin storage management API tests (014-admin-storage).

Covers:
  - US2 (FR-005): require_owner_only() strictly denies aal2 admins from fetching
    another user's /api/reports/{id}/source-pdf, /marker-preview, and
    /marker-preview/docx while allowing the document owner.
"""
from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

API_DIR = Path(__file__).resolve().parents[1] / "api"
if str(API_DIR) not in sys.path:
    sys.path.insert(0, str(API_DIR))

import app as api_app  # noqa: E402
from auth import AuthedUser, require_owner_only, verify_supabase_jwt  # noqa: E402


OWNER_ID = "11111111-1111-4111-8111-111111111111"
ADMIN_ID = "22222222-2222-4222-8222-222222222222"
REPORT_ID = "33333333-3333-4333-8333-333333333333"


def _make_user(user_id: str, *, is_admin: bool = False) -> AuthedUser:
    return AuthedUser(
        user_id=user_id,
        email=f"{user_id[:8]}@example.com",
        role="admin" if is_admin else "user",
        is_admin=is_admin,
    )


def test_require_owner_only_denies_admin_and_allows_owner():
    owner = _make_user(OWNER_ID, is_admin=False)
    admin = _make_user(ADMIN_ID, is_admin=True)
    admin_owner = _make_user(OWNER_ID, is_admin=True)

    require_owner_only(OWNER_ID, owner)
    require_owner_only(OWNER_ID, admin_owner)

    with pytest.raises(HTTPException) as exc:
        require_owner_only(OWNER_ID, admin)
    assert exc.value.status_code == 404

    with pytest.raises(HTTPException) as exc2:
        require_owner_only(None, admin)
    assert exc2.value.status_code == 404


def test_document_content_preview_routes_deny_aal2_admin_and_allow_owner(monkeypatch, tmp_path):
    fake_pdf = tmp_path / f"{REPORT_ID}.pdf"
    fake_pdf.write_bytes(b"%PDF-1.4\n%test\n")
    fake_docx = tmp_path / f"{REPORT_ID}.docx"
    fake_docx.write_bytes(b"PK\x03\x04fake-docx")

    monkeypatch.setattr(api_app, "get_report", lambda rid: {"id": rid, "user_id": OWNER_ID} if rid == REPORT_ID else None)
    monkeypatch.setattr(api_app, "get_client", lambda: None)
    monkeypatch.setattr(api_app, "LOCAL_PDF_FALLBACK_DIR", tmp_path)
    monkeypatch.setattr(
        api_app,
        "get_marker_preview",
        lambda rid: {"status": "ready", "html": "<p>preview</p>", "docx_ready": True, "error": None},
    )
    monkeypatch.setattr(api_app, "has_docx_ready", lambda rid: str(fake_docx))

    client = TestClient(api_app.app)
    try:
        # 1. MFA-verified admin requesting another user's document -> 404 across all 3 endpoints
        api_app.app.dependency_overrides[verify_supabase_jwt] = lambda: _make_user(ADMIN_ID, is_admin=True)
        for path in (
            f"/api/reports/{REPORT_ID}/source-pdf",
            f"/api/reports/{REPORT_ID}/marker-preview",
            f"/api/reports/{REPORT_ID}/marker-preview/docx",
        ):
            resp = client.get(path)
            assert resp.status_code == 404, f"Admin must receive 404 on {path}, got {resp.status_code}"

        # 2. Document owner succeeds on all 3 endpoints
        api_app.app.dependency_overrides[verify_supabase_jwt] = lambda: _make_user(OWNER_ID, is_admin=False)
        assert client.get(f"/api/reports/{REPORT_ID}/source-pdf").status_code == 200
        assert client.get(f"/api/reports/{REPORT_ID}/marker-preview").status_code == 200
        assert client.get(f"/api/reports/{REPORT_ID}/marker-preview/docx").status_code == 200
    finally:
        api_app.app.dependency_overrides.clear()


# ---------------------------------------------------------------------------
# US3: POST /api/admin/storage/delete & support._public_attachment tests
# ---------------------------------------------------------------------------


import admin_storage  # noqa: E402
import support as support_api  # noqa: E402


class _FakeRpcExec:
    def __init__(self, data):
        self.data = data

    def execute(self):
        return self


class _FakeStorageBucket:
    def __init__(self, bucket_id: str, fail_paths: set[str], removed_log: list[tuple[str, list[str]]]):
        self.bucket_id = bucket_id
        self.fail_paths = fail_paths
        self.removed_log = removed_log

    def remove(self, paths: list[str]):
        self.removed_log.append((self.bucket_id, list(paths)))
        if any(p in self.fail_paths for p in paths):
            raise RuntimeError("Simulated storage error")
        return {"data": paths}

    def create_signed_url(self, path: str, ttl: int):
        return {"signedURL": f"https://signed.example/{self.bucket_id}/{path}?ttl={ttl}"}


class _FakeStorageClient:
    def __init__(self, fail_by_bucket: dict[str, set[str]] | None = None):
        self.fail_by_bucket = fail_by_bucket or {}
        self.removed_log: list[tuple[str, list[str]]] = []

    def from_(self, bucket_id: str):
        return _FakeStorageBucket(bucket_id, self.fail_by_bucket.get(bucket_id, set()), self.removed_log)


class _FakeSupabase:
    def __init__(self, resolved_rows: list[dict], fail_by_bucket: dict[str, set[str]] | None = None):
        self.resolved_rows = resolved_rows
        self.storage = _FakeStorageClient(fail_by_bucket)
        self.rpc_calls: list[tuple[str, dict]] = []

    def rpc(self, name: str, params: dict):
        self.rpc_calls.append((name, params))
        if name == "admin_storage_resolve_targets":
            return _FakeRpcExec(self.resolved_rows)
        if name == "admin_storage_mark_files_deleted":
            return _FakeRpcExec({"updated_documents": 1})
        return _FakeRpcExec({})


def test_storage_delete_auth_and_validation(monkeypatch):
    client = TestClient(api_app.app)
    try:
        # 401 when unauthenticated
        resp = client.post(
            "/api/admin/storage/delete",
            json={"files": [{"bucket_id": "documents", "storage_path": "u1/d1.pdf"}]},
        )
        assert resp.status_code == 401

        # 403 for regular non-admin user
        api_app.app.dependency_overrides[verify_supabase_jwt] = lambda: _make_user(OWNER_ID, is_admin=False)
        resp = client.post(
            "/api/admin/storage/delete",
            json={"files": [{"bucket_id": "documents", "storage_path": "u1/d1.pdf"}]},
        )
        assert resp.status_code == 403

        # 403 for aal1-only admin (role='admin', is_admin=False without MFA)
        api_app.app.dependency_overrides[verify_supabase_jwt] = lambda: AuthedUser(
            user_id=ADMIN_ID, email="a@example.com", role="admin", is_admin=False
        )
        resp = client.post(
            "/api/admin/storage/delete",
            json={"files": [{"bucket_id": "documents", "storage_path": "u1/d1.pdf"}]},
        )
        assert resp.status_code == 403

        # 422 validation errors for MFA admin
        api_app.app.dependency_overrides[verify_supabase_jwt] = lambda: _make_user(ADMIN_ID, is_admin=True)
        for bad_payload in (
            {"files": []},
            {"files": [{"bucket_id": "invalid-bucket", "storage_path": "a/b.pdf"}]},
            {"files": [{"bucket_id": "documents", "storage_path": "/leading/slash.pdf"}]},
            {"files": [{"bucket_id": "documents", "storage_path": "u1/../escape.pdf"}]},
            {"files": [{"bucket_id": "documents", "storage_path": "u1\\backslash.pdf"}]},
            {
                "files": [
                    {"bucket_id": "documents", "storage_path": f"u1/{i}.pdf"}
                    for i in range(201)
                ]
            },
        ):
            r = client.post("/api/admin/storage/delete", json=bad_payload)
            assert r.status_code == 422, f"Expected 422 for {bad_payload}, got {r.status_code}"
    finally:
        api_app.app.dependency_overrides.clear()


def test_storage_delete_bulk_all_buckets_cleanup_and_audit_truncation(monkeypatch):
    doc_path = f"{OWNER_ID}/{REPORT_ID}.pdf"
    resolved = [
        {
            "bucket_id": "documents",
            "storage_path": doc_path,
            "exists": True,
            "category": "documents",
            "display_name": "thesis.pdf",
            "size_bytes": 5000,
            "owner_id": OWNER_ID,
            "owner_email": "alice@example.com",
        },
        {
            "bucket_id": "support-attachments",
            "storage_path": "tickets/1/missing.png",
            "exists": False,
            "category": "support",
            "display_name": "missing.png",
            "size_bytes": 0,
            "owner_id": None,
            "owner_email": "guest@example.org",
        },
    ]
    # Add 55 more items in announcement-images to test >50 audit truncation
    req_files = [
        {"bucket_id": "documents", "storage_path": doc_path},
        {"bucket_id": "documents", "storage_path": doc_path},  # duplicate should be deduplicated
        {"bucket_id": "support-attachments", "storage_path": "tickets/1/missing.png"},
    ]
    for idx in range(55):
        p = f"banner-{idx}.png"
        req_files.append({"bucket_id": "announcement-images", "storage_path": p})
        resolved.append(
            {
                "bucket_id": "announcement-images",
                "storage_path": p,
                "exists": True,
                "category": "announcements",
                "display_name": p,
                "size_bytes": 100,
                "owner_id": ADMIN_ID,
                "owner_email": "admin@example.com",
            }
        )

    fake_sb = _FakeSupabase(resolved)
    cleaned_reports: list[str] = []
    audit_events: list[dict] = []

    monkeypatch.setattr(admin_storage, "get_client", lambda: fake_sb)
    monkeypatch.setattr(admin_storage, "_document_cleanup_hook", lambda rid: cleaned_reports.append(rid))
    monkeypatch.setattr(
        admin_storage,
        "record_admin_action",
        lambda actor, action, **kwargs: audit_events.append({"actor": actor, "action": action, **kwargs}),
    )

    client = TestClient(api_app.app)
    try:
        api_app.app.dependency_overrides[verify_supabase_jwt] = lambda: _make_user(ADMIN_ID, is_admin=True)
        resp = client.post("/api/admin/storage/delete", json={"files": req_files})
        assert resp.status_code == 200
        data = resp.json()

        assert data["deleted_count"] == 56
        assert data["already_missing_count"] == 1
        assert data["failed_count"] == 0
        assert data["bytes_reclaimed"] == 5000 + 55 * 100
        assert cleaned_reports == [REPORT_ID]

        # Parent marking called with deleted + already_missing (57 total unique items)
        mark_calls = [params for name, params in fake_sb.rpc_calls if name == "admin_storage_mark_files_deleted"]
        assert len(mark_calls) == 1
        assert len(mark_calls[0]["p_items"]) == 57

        # Audit log written once, capped at 50 files with truncation flags and zero doc body
        assert len(audit_events) == 1
        ev = audit_events[0]
        assert ev["action"] == "storage.files_deleted"
        assert ev["target_table"] == "storage"
        assert ev["metadata"]["deleted_count"] == 56
        assert ev["metadata"]["bytes_reclaimed"] == 10500
        assert len(ev["metadata"]["files"]) == 50
        assert ev["metadata"]["files_truncated"] is True
        assert ev["metadata"]["omitted_file_count"] == 6
    finally:
        api_app.app.dependency_overrides.clear()


def test_storage_delete_partial_failure_does_not_stamp_failed_items(monkeypatch):
    resolved = [
        {
            "bucket_id": "feedback-uploads",
            "storage_path": "u1/ok.png",
            "exists": True,
            "category": "feedback",
            "display_name": "ok.png",
            "size_bytes": 2048,
            "owner_id": OWNER_ID,
            "owner_email": "alice@example.com",
        },
        {
            "bucket_id": "feedback-uploads",
            "storage_path": "u1/boom.png",
            "exists": True,
            "category": "feedback",
            "display_name": "boom.png",
            "size_bytes": 4096,
            "owner_id": OWNER_ID,
            "owner_email": "alice@example.com",
        },
    ]
    fake_sb = _FakeSupabase(resolved, fail_by_bucket={"feedback-uploads": {"u1/boom.png"}})
    audit_events: list[dict] = []
    monkeypatch.setattr(admin_storage, "get_client", lambda: fake_sb)
    monkeypatch.setattr(
        admin_storage,
        "record_admin_action",
        lambda actor, action, **kwargs: audit_events.append({"actor": actor, "action": action, **kwargs}),
    )

    client = TestClient(api_app.app)
    try:
        api_app.app.dependency_overrides[verify_supabase_jwt] = lambda: _make_user(ADMIN_ID, is_admin=True)
        resp = client.post(
            "/api/admin/storage/delete",
            json={
                "files": [
                    {"bucket_id": "feedback-uploads", "storage_path": "u1/ok.png"},
                    {"bucket_id": "feedback-uploads", "storage_path": "u1/boom.png"},
                ]
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        assert data["deleted_count"] == 1
        assert data["failed_count"] == 1
        assert data["bytes_reclaimed"] == 2048
        assert data["failed"][0]["storage_path"] == "u1/boom.png"

        # Only u1/ok.png is stamped; failed u1/boom.png is NOT stamped
        mark_calls = [params for name, params in fake_sb.rpc_calls if name == "admin_storage_mark_files_deleted"]
        assert len(mark_calls) == 1
        assert mark_calls[0]["p_items"] == [{"bucket_id": "feedback-uploads", "storage_path": "u1/ok.png"}]
        assert len(audit_events) == 1
        assert audit_events[0]["target_user_id"] == OWNER_ID
    finally:
        api_app.app.dependency_overrides.clear()


def test_support_public_attachment_marks_file_deleted_without_signing():
    fake_sb = _FakeSupabase([])
    deleted_att = {
        "id": "att-1",
        "filename": "receipt.png",
        "content_type": "image/png",
        "size_bytes": 1234,
        "path": "tickets/1/receipt.png",
        "file_deleted_at": "2026-12-06T12:00:00+00:00",
    }
    res_deleted = support_api._public_attachment(fake_sb, deleted_att)
    assert res_deleted["file_deleted"] is True
    assert res_deleted["url"] is None

    active_att = {**deleted_att, "id": "att-2", "file_deleted_at": None}
    res_active = support_api._public_attachment(fake_sb, active_att)
    assert res_active["file_deleted"] is False
    assert res_active["url"] is not None and "receipt.png" in res_active["url"]
