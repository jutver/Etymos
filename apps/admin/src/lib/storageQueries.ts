// Admin Storage queries (014-admin-storage): MFA-gated Supabase RPC wrappers
// for overview aggregation and paginated file inventory across all 5 buckets.
import {
  announcementImageUrl,
  supabase,
  type StorageCategory,
  type StorageDeleteResult,
  type StorageDeleteTarget,
  type StorageFilesPage,
  type StorageHygieneGroup,
  type StorageOverview,
  type StorageSortOrder,
  type StoredFileEntry,
} from "@etymos/shared";
import { ApiError } from "./api";
import { extractErrorMessage, friendlyError } from "./errors";
import { t } from "./i18n";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:8000";

export interface StorageListParams {
  category?: StorageCategory | null;
  status?: StorageHygieneGroup | null;
  ownerId?: string | null;
  ownerEmail?: string | null;
  search?: string | null;
  sort?: StorageSortOrder;
  limit?: number;
  offset?: number;
}

export async function fetchStorageOverview(): Promise<StorageOverview> {
  const { data, error } = await supabase.rpc("admin_storage_overview");
  if (error) throw error;
  return data as StorageOverview;
}

export async function listStorageFiles(params: StorageListParams = {}): Promise<StorageFilesPage> {
  const { data, error } = await supabase.rpc("admin_list_storage_files", {
    p_category: params.category ?? null,
    p_status: params.status ?? null,
    p_owner_id: params.ownerId ?? null,
    p_owner_email: params.ownerEmail?.trim() ? params.ownerEmail.trim() : null,
    p_search: params.search?.trim() ? params.search.trim() : null,
    p_sort: params.sort ?? "newest",
    p_limit: params.limit ?? 25,
    p_offset: params.offset ?? 0,
  });
  if (error) throw error;
  return data as StorageFilesPage;
}

export async function getStoragePreviewUrl(
  entry: Pick<StoredFileEntry, "bucket_id" | "category" | "storage_path" | "can_preview">,
): Promise<string> {
  // Hard privacy guard (FR-005): admin UI/client must never resolve or sign user Documents.
  if (entry.bucket_id === "documents" || entry.category === "documents" || !entry.can_preview) {
    throw new Error(t("Document contents are private and cannot be viewed."));
  }
  if (entry.bucket_id === "announcement-images") {
    const publicUrl = announcementImageUrl(entry.storage_path);
    if (!publicUrl) throw new Error(t("Couldn't open the file."));
    return publicUrl;
  }
  const { data, error } = await supabase.storage
    .from(entry.bucket_id)
    .createSignedUrl(entry.storage_path, 120);
  if (error || !data?.signedUrl) {
    throw error ?? new Error(t("Couldn't open the file."));
  }
  return data.signedUrl;
}

export async function deleteStorageFiles(
  targets: StorageDeleteTarget[],
): Promise<StorageDeleteResult> {
  if (targets.length === 0) {
    return {
      deleted_count: 0,
      already_missing_count: 0,
      failed_count: 0,
      bytes_reclaimed: 0,
      deleted: [],
      already_missing: [],
      failed: [],
    };
  }
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new ApiError(t("Your session has expired. Sign in again."), 401);
  }
  const response = await fetch(`${API_BASE_URL}/api/admin/storage/delete`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ files: targets }),
  });
  if (!response.ok) {
    const text = await response.text();
    let message = text || t("Request failed with {{status}}", { status: response.status });
    try {
      const parsed = JSON.parse(text) as { detail?: unknown };
      if (typeof parsed.detail === "string") message = parsed.detail;
    } catch {
      // non-JSON response
    }
    throw new ApiError(message, response.status);
  }
  return (await response.json()) as StorageDeleteResult;
}

export function friendlyStorageError(err: unknown): string {
  const raw = extractErrorMessage(err);
  if (/admins only|42501|insufficient_privilege/i.test(raw)) {
    return t("Only admins signed in with an authenticator code can access storage management.");
  }
  if (/does not exist|could not find the function/i.test(raw)) {
    return t("Storage management database migration has not been applied yet.");
  }
  return friendlyError(err);
}
