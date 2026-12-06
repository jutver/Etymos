import { beforeEach, describe, expect, it, vi } from "vitest";

const rpcMock = vi.fn();
const createSignedUrlMock = vi.fn();
const getPublicUrlMock = vi.fn();
const getSessionMock = vi.fn();

vi.mock("@etymos/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@etymos/shared")>();
  return {
    ...actual,
    announcementImageUrl: (path: string | null) => getPublicUrlMock(path),
    supabase: {
      ...actual.supabase,
      rpc: (...args: unknown[]) => rpcMock(...args),
      auth: {
        ...actual.supabase.auth,
        getSession: () => getSessionMock(),
      },
      storage: {
        from: (bucket: string) => ({
          createSignedUrl: (path: string, ttl: number) => createSignedUrlMock(bucket, path, ttl),
        }),
      },
    },
  };
});

import {
  deleteStorageFiles,
  fetchStorageOverview,
  friendlyStorageError,
  getStoragePreviewUrl,
  listStorageFiles,
} from "./storageQueries";

describe("storageQueries", () => {
  beforeEach(() => {
    rpcMock.mockReset();
    createSignedUrlMock.mockReset();
    getPublicUrlMock.mockReset();
    getSessionMock.mockReset();
    vi.restoreAllMocks();
  });

  it("fetchStorageOverview calls admin_storage_overview RPC", async () => {
    const payload = {
      total_bytes: 1024,
      total_files: 1,
      categories: [],
      orphaned: { file_count: 0, total_bytes: 0 },
      reclaimable: { file_count: 0, total_bytes: 0 },
      top_owners: [],
    };
    rpcMock.mockResolvedValueOnce({ data: payload, error: null });

    const res = await fetchStorageOverview();
    expect(rpcMock).toHaveBeenCalledWith("admin_storage_overview");
    expect(res).toEqual(payload);
  });

  it("listStorageFiles forwards default RPC parameters cleanly", async () => {
    const page = { total: 0, limit: 25, offset: 0, rows: [] };
    rpcMock.mockResolvedValueOnce({ data: page, error: null });

    const res = await listStorageFiles();
    expect(rpcMock).toHaveBeenCalledWith("admin_list_storage_files", {
      p_category: null,
      p_status: null,
      p_owner_id: null,
      p_owner_email: null,
      p_search: null,
      p_sort: "newest",
      p_limit: 25,
      p_offset: 0,
    });
    expect(res).toEqual(page);
  });

  it("maps MFA privilege errors to a friendly message", () => {
    const msg = friendlyStorageError(new Error("Admins only."));
    expect(msg).toContain("authenticator code");
  });

  it("getStoragePreviewUrl unconditionally rejects documents even if can_preview is spoofed", async () => {
    await expect(
      getStoragePreviewUrl({
        bucket_id: "documents",
        category: "documents",
        storage_path: "u1/d1.pdf",
        can_preview: true,
      }),
    ).rejects.toThrow(/private/i);
    expect(createSignedUrlMock).not.toHaveBeenCalled();

    await expect(
      getStoragePreviewUrl({
        bucket_id: "student-verification",
        category: "documents",
        storage_path: "u1/d1.pdf",
        can_preview: true,
      }),
    ).rejects.toThrow(/private/i);
    expect(createSignedUrlMock).not.toHaveBeenCalled();
  });

  it("getStoragePreviewUrl resolves public announcement URLs and 120s signed URLs for private non-doc buckets", async () => {
    getPublicUrlMock.mockReturnValueOnce("https://cdn.example/announcement-images/banner.png");
    const annUrl = await getStoragePreviewUrl({
      bucket_id: "announcement-images",
      category: "announcements",
      storage_path: "banner.png",
      can_preview: true,
    });
    expect(annUrl).toBe("https://cdn.example/announcement-images/banner.png");
    expect(createSignedUrlMock).not.toHaveBeenCalled();

    for (const [bucket, category] of [
      ["student-verification", "verification"],
      ["support-attachments", "support"],
      ["feedback-uploads", "feedback"],
    ] as const) {
      createSignedUrlMock.mockResolvedValueOnce({
        data: { signedUrl: `https://signed.example/${bucket}/file.png` },
        error: null,
      });
      const url = await getStoragePreviewUrl({
        bucket_id: bucket,
        category,
        storage_path: "u1/file.png",
        can_preview: true,
      });
      expect(url).toBe(`https://signed.example/${bucket}/file.png`);
      expect(createSignedUrlMock).toHaveBeenCalledWith(bucket, "u1/file.png", 120);
    }
  });

  it("deleteStorageFiles posts targets with Bearer token and surfaces API errors", async () => {
    const empty = await deleteStorageFiles([]);
    expect(empty.deleted_count).toBe(0);

    getSessionMock.mockResolvedValueOnce({ data: { session: { access_token: "tok-123" } } });
    const resultPayload = {
      deleted_count: 1,
      already_missing_count: 0,
      failed_count: 0,
      bytes_reclaimed: 2048,
      deleted: [{ bucket_id: "documents", storage_path: "u1/d1.pdf" }],
      already_missing: [],
      failed: [],
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(resultPayload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const res = await deleteStorageFiles([{ bucket_id: "documents", storage_path: "u1/d1.pdf" }]);
    expect(res).toEqual(resultPayload);
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringMatching(/\/api\/admin\/storage\/delete$/),
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer tok-123" }),
      }),
    );

    getSessionMock.mockResolvedValueOnce({ data: { session: { access_token: "tok-123" } } });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ detail: "Admins only." }), { status: 403 }),
    );
    await expect(
      deleteStorageFiles([{ bucket_id: "documents", storage_path: "u1/d1.pdf" }]),
    ).rejects.toThrow("Admins only.");
  });

  it("listStorageFiles forwards category, hygiene status, owner, search, sort, and pagination parameters", async () => {
    const page = { total: 42, limit: 50, offset: 50, rows: [] };
    rpcMock.mockResolvedValueOnce({ data: page, error: null });

    await listStorageFiles({
      category: "support",
      status: "reclaimable",
      ownerId: "11111111-1111-4111-8111-111111111111",
      ownerEmail: "  guest@example.org  ",
      search: "  #1042 ",
      sort: "largest",
      limit: 50,
      offset: 50,
    });

    expect(rpcMock).toHaveBeenCalledWith("admin_list_storage_files", {
      p_category: "support",
      p_status: "reclaimable",
      p_owner_id: "11111111-1111-4111-8111-111111111111",
      p_owner_email: "guest@example.org",
      p_search: "#1042",
      p_sort: "largest",
      p_limit: 50,
      p_offset: 50,
    });

    for (const sort of ["newest", "oldest", "largest", "smallest"] as const) {
      rpcMock.mockResolvedValueOnce({ data: page, error: null });
      await listStorageFiles({ sort, search: "   " });
      expect(rpcMock).toHaveBeenLastCalledWith(
        "admin_list_storage_files",
        expect.objectContaining({ p_sort: sort, p_search: null }),
      );
    }
  });
});
