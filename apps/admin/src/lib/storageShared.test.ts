import { describe, expect, it } from "vitest";
import {
  fileFormatLabel,
  formatStorageBytes,
  isInlinePreviewable,
  resolveStorageLinkedRoute,
  STORAGE_BUCKETS,
  STORAGE_CATEGORIES,
} from "@etymos/shared";

describe("@etymos/shared storage helpers", () => {
  it("exposes all 5 storage categories and buckets", () => {
    expect(STORAGE_CATEGORIES).toEqual([
      "documents",
      "verification",
      "support",
      "feedback",
      "announcements",
    ]);
    expect(STORAGE_BUCKETS).toEqual([
      "documents",
      "student-verification",
      "support-attachments",
      "feedback-uploads",
      "announcement-images",
    ]);
  });

  it("formats bytes cleanly including 0 B, negative, KB, MB, and GB", () => {
    expect(formatStorageBytes(0)).toBe("0 B");
    expect(formatStorageBytes(-10)).toBe("0 B");
    expect(formatStorageBytes(Number.NaN)).toBe("0 B");
    expect(formatStorageBytes(512)).toBe("512 B");
    expect(formatStorageBytes(1024)).toBe("1 KB");
    expect(formatStorageBytes(1536)).toBe("1.5 KB");
    expect(formatStorageBytes(10 * 1024 * 1024)).toBe("10 MB");
    expect(formatStorageBytes(1.5 * 1024 * 1024 * 1024)).toBe("1.5 GB");
  });

  it("derives short file format labels from MIME type or extension", () => {
    expect(fileFormatLabel("application/pdf", "paper.pdf")).toBe("PDF");
    expect(fileFormatLabel("message/rfc822", "inbound.eml")).toBe("EML");
    expect(fileFormatLabel("image/jpeg", "card.jpg")).toBe("JPEG");
    expect(
      fileFormatLabel(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "draft.docx",
      ),
    ).toBe("DOCX");
    expect(fileFormatLabel(null, "notes.csv")).toBe("CSV");
    expect(fileFormatLabel(null, "photo.jpg")).toBe("JPEG");
    expect(fileFormatLabel("application/octet-stream", "noext")).toBe("FILE");
  });

  it("checks inline previewability and always refuses documents", () => {
    expect(
      isInlinePreviewable({
        bucket_id: "documents",
        category: "documents",
        can_preview: true,
        mime_type: "application/pdf",
        display_name: "thesis.pdf",
      }),
    ).toBe(false);

    expect(
      isInlinePreviewable({
        bucket_id: "student-verification",
        category: "verification",
        can_preview: true,
        mime_type: "image/png",
        display_name: "id.png",
      }),
    ).toBe(true);

    expect(
      isInlinePreviewable({
        bucket_id: "feedback-uploads",
        category: "feedback",
        can_preview: true,
        mime_type: "application/pdf",
        display_name: "report.pdf",
      }),
    ).toBe(true);

    expect(
      isInlinePreviewable({
        bucket_id: "support-attachments",
        category: "support",
        can_preview: true,
        mime_type: "message/rfc822",
        display_name: "inbound.eml",
      }),
    ).toBe(false);
  });

  it("resolveStorageLinkedRoute maps all 4 non-document categories and always returns null for documents and orphans", () => {
    expect(
      resolveStorageLinkedRoute({
        category: "documents",
        linked_record_id: "doc-123",
        linked_record_secondary_id: null,
        linked_status: "active",
      }),
    ).toBeNull();

    expect(
      resolveStorageLinkedRoute({
        category: "verification",
        linked_record_id: "vr-1",
        linked_record_secondary_id: null,
        linked_status: "pending",
      }),
    ).toBe("/verification");

    expect(
      resolveStorageLinkedRoute({
        category: "support",
        linked_record_id: "1042",
        linked_record_secondary_id: null,
        linked_status: "open",
      }),
    ).toBe("/support/1042");

    expect(
      resolveStorageLinkedRoute({
        category: "feedback",
        linked_record_id: "7",
        linked_record_secondary_id: "sub-1",
        linked_status: "submitted",
      }),
    ).toBe("/feedback/7?tab=responses");

    expect(
      resolveStorageLinkedRoute({
        category: "announcements",
        linked_record_id: "ann-1",
        linked_record_secondary_id: null,
        linked_status: "active",
      }),
    ).toBe("/announcements");

    expect(
      resolveStorageLinkedRoute({
        category: "announcements",
        linked_record_id: "ann-2",
        linked_record_secondary_id: "user-99",
        linked_status: "active",
      }),
    ).toBe("/users/user-99/messages");

    expect(
      resolveStorageLinkedRoute({
        category: "support",
        linked_record_id: "1042",
        linked_record_secondary_id: null,
        linked_status: "orphaned",
      }),
    ).toBeNull();
  });
});
