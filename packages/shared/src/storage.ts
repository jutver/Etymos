/**
 * Shared Admin Storage Management types and pure helpers (014-admin-storage).
 * Mirrors `data-model.md` §2–§3 and the PostgreSQL RPC / FastAPI contracts.
 */

export type StorageCategory =
  | "documents"
  | "verification"
  | "support"
  | "feedback"
  | "announcements";

export type StorageBucketId =
  | "documents"
  | "student-verification"
  | "support-attachments"
  | "feedback-uploads"
  | "announcement-images";

export type StorageHygieneGroup = "active" | "reclaimable" | "orphaned";

export type StorageOwnerKind = "user" | "guest" | "admin" | "deleted_user" | "unknown";

export type StorageFileSubtype = "attachment" | "raw_email" | "temp_upload" | null;

export type StorageSortOrder = "newest" | "oldest" | "largest" | "smallest";

export const STORAGE_CATEGORIES: readonly StorageCategory[] = [
  "documents",
  "verification",
  "support",
  "feedback",
  "announcements",
] as const;

export const STORAGE_BUCKETS: readonly StorageBucketId[] = [
  "documents",
  "student-verification",
  "support-attachments",
  "feedback-uploads",
  "announcement-images",
] as const;

export const STORAGE_CATEGORY_TO_BUCKET: Record<StorageCategory, StorageBucketId> = {
  documents: "documents",
  verification: "student-verification",
  support: "support-attachments",
  feedback: "feedback-uploads",
  announcements: "announcement-images",
};

export interface StoredFileEntry {
  bucket_id: StorageBucketId;
  storage_path: string;
  category: StorageCategory;
  subtype: StorageFileSubtype;
  display_name: string;
  mime_type: string | null;
  size_bytes: number;
  uploaded_at: string;
  owner_id: string | null;
  owner_email: string | null;
  owner_name: string | null;
  owner_kind: StorageOwnerKind;
  linked_record_id: string | null;
  linked_record_label: string | null;
  linked_record_secondary_id: string | null;
  linked_status: string;
  hygiene_group: StorageHygieneGroup;
  can_preview: boolean;
}

export interface StorageCategoryBreakdown {
  category: StorageCategory;
  bucket_id: StorageBucketId;
  file_count: number;
  total_bytes: number;
  share_percent: number;
}

export interface StorageTopOwner {
  owner_key: string;
  owner_id: string | null;
  owner_email: string | null;
  owner_name: string | null;
  owner_kind: StorageOwnerKind;
  file_count: number;
  total_bytes: number;
}

export interface StorageOverview {
  total_bytes: number;
  total_files: number;
  categories: StorageCategoryBreakdown[];
  orphaned: { file_count: number; total_bytes: number };
  reclaimable: { file_count: number; total_bytes: number };
  top_owners: StorageTopOwner[];
}

export interface StorageFilesPage {
  total: number;
  limit: number;
  offset: number;
  rows: StoredFileEntry[];
}

export interface StorageDeleteTarget {
  bucket_id: StorageBucketId;
  storage_path: string;
}

export interface StorageDeleteFailure {
  bucket_id: StorageBucketId;
  storage_path: string;
  reason: string;
}

export interface StorageDeleteResult {
  deleted_count: number;
  already_missing_count: number;
  failed_count: number;
  bytes_reclaimed: number;
  deleted: StorageDeleteTarget[];
  already_missing: StorageDeleteTarget[];
  failed: StorageDeleteFailure[];
}

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** Human-readable binary byte formatter (0 B, 512 B, 1.5 KB, 12.4 MB, 1.02 GB). */
export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < BYTE_UNITS.length - 1) {
    value /= 1024;
    idx += 1;
  }
  if (idx === 0) return `${Math.round(value)} B`;
  const decimals = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  const formatted = value.toFixed(decimals).replace(/\.?0+$/, "");
  return `${formatted} ${BYTE_UNITS[idx]}`;
}

const MIME_SHORT_LABELS: Record<string, string> = {
  "application/pdf": "PDF",
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/jpg": "JPEG",
  "image/webp": "WEBP",
  "image/gif": "GIF",
  "image/heic": "HEIC",
  "image/heif": "HEIF",
  "message/rfc822": "EML",
  "text/plain": "TXT",
  "text/csv": "CSV",
  "application/json": "JSON",
  "application/zip": "ZIP",
  "application/msword": "DOC",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "DOCX",
  "application/vnd.ms-excel": "XLS",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "XLSX",
  "application/vnd.ms-powerpoint": "PPT",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PPTX",
};

/** Short human format label (PDF, PNG, EML, DOCX, …) derived from MIME type or filename extension. */
export function fileFormatLabel(mimeType: string | null | undefined, fileName?: string | null): string {
  const mime = (mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime && MIME_SHORT_LABELS[mime]) return MIME_SHORT_LABELS[mime];
  if (fileName) {
    const clean = fileName.trim();
    const dot = clean.lastIndexOf(".");
    if (dot > 0 && dot < clean.length - 1) {
      const ext = clean.slice(dot + 1).toUpperCase();
      if (/^[A-Z0-9]{1,8}$/.test(ext)) return ext === "JPG" ? "JPEG" : ext;
    }
  }
  if (mime.startsWith("image/")) {
    const sub = mime.slice("image/".length).toUpperCase();
    if (/^[A-Z0-9]{1,8}$/.test(sub)) return sub;
  }
  return "FILE";
}

/** True when a non-document file can be rendered inline (images and PDFs). Documents always return false. */
export function isInlinePreviewable(
  entry: Pick<StoredFileEntry, "bucket_id" | "category" | "can_preview" | "mime_type" | "display_name">,
): boolean {
  if (entry.bucket_id === "documents" || entry.category === "documents" || !entry.can_preview) {
    return false;
  }
  const mime = (entry.mime_type ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime === "application/pdf") return true;
  if (mime.startsWith("image/") && mime !== "image/svg+xml") return true;
  const lower = (entry.display_name ?? "").trim().toLowerCase();
  return (
    lower.endsWith(".pdf") ||
    lower.endsWith(".png") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".webp") ||
    lower.endsWith(".gif")
  );
}

/**
 * Resolves the admin dashboard route for a StoredFileEntry's linked record.
 * Strictly returns `null` for `documents` (privacy) and orphaned entries.
 */
export function resolveStorageLinkedRoute(
  entry: Pick<
    StoredFileEntry,
    "category" | "linked_record_id" | "linked_record_secondary_id" | "linked_status"
  >,
): string | null {
  if (entry.category === "documents") return null;
  if (entry.linked_status === "orphaned" || !entry.linked_record_id) return null;

  switch (entry.category) {
    case "verification":
      return "/verification";
    case "support":
      return `/support/${encodeURIComponent(entry.linked_record_id)}`;
    case "feedback":
      return `/feedback/${encodeURIComponent(entry.linked_record_id)}?tab=responses`;
    case "announcements":
      if (entry.linked_record_secondary_id) {
        return `/users/${encodeURIComponent(entry.linked_record_secondary_id)}/messages`;
      }
      return "/announcements";
    default:
      return null;
  }
}
