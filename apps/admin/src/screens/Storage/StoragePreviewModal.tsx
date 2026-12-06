import { useEffect, useState } from "react";
import { ArrowSquareOut, DownloadSimple, WarningCircle, X } from "@phosphor-icons/react";
import {
  fileFormatLabel,
  formatStorageBytes,
  type StoredFileEntry,
} from "@etymos/shared";
import { Skeleton } from "../../components/Skeleton";
import { t } from "../../lib/i18n";
import { friendlyStorageError, getStoragePreviewUrl } from "../../lib/storageQueries";

interface StoragePreviewModalProps {
  entry: StoredFileEntry;
  onClose: () => void;
}

function isPdf(entry: StoredFileEntry): boolean {
  const mime = (entry.mime_type ?? "").toLowerCase();
  if (mime.includes("application/pdf")) return true;
  return entry.display_name.toLowerCase().endsWith(".pdf");
}

function isImage(entry: StoredFileEntry): boolean {
  const mime = (entry.mime_type ?? "").toLowerCase();
  if (mime.startsWith("image/") && mime !== "image/svg+xml") return true;
  const lower = entry.display_name.toLowerCase();
  return (
    lower.endsWith(".png") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg") ||
    lower.endsWith(".webp") ||
    lower.endsWith(".gif")
  );
}

export function StoragePreviewModal({ entry, onClose }: StoragePreviewModalProps) {
  const blocked = entry.bucket_id === "documents" || entry.category === "documents" || !entry.can_preview;
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(!blocked);
  const [error, setError] = useState<string | null>(
    blocked ? t("Document contents are private and cannot be viewed.") : null,
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (blocked) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setUrl(null);
    getStoragePreviewUrl(entry)
      .then((resolved) => {
        if (!cancelled) setUrl(resolved);
      })
      .catch((err) => {
        if (!cancelled) setError(friendlyStorageError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [blocked, entry]);

  if (blocked) return null;

  const pdf = isPdf(entry);
  const image = !pdf && isImage(entry);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={entry.display_name}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-card border border-border bg-surface shadow-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3.5">
          <div className="min-w-0">
            <p className="truncate text-body font-medium text-fg" title={entry.display_name}>
              {entry.display_name}
            </p>
            <p className="mt-0.5 text-caption text-fg-muted">
              {fileFormatLabel(entry.mime_type, entry.display_name)} ·{" "}
              {formatStorageBytes(entry.size_bytes)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {url && (
              <>
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-control border border-border px-2.5 py-1.5 text-caption font-medium text-fg transition hover:bg-surface-raised"
                >
                  <ArrowSquareOut size={15} weight="bold" />
                  {t("Open in new tab")}
                </a>
                <a
                  href={url}
                  download={entry.display_name}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-control border border-border px-2.5 py-1.5 text-caption font-medium text-fg transition hover:bg-surface-raised"
                >
                  <DownloadSimple size={15} weight="bold" />
                  {t("Download")}
                </a>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              title={t("Close")}
              className="flex size-8 cursor-pointer items-center justify-center rounded-control text-fg-muted transition hover:bg-surface-raised active:scale-95"
            >
              <X size={16} weight="bold" />
            </button>
          </div>
        </div>

        <div className="flex min-h-[20rem] flex-1 items-center justify-center overflow-auto bg-surface-muted/50 p-4">
          {loading ? (
            <div className="flex w-full max-w-lg flex-col items-center gap-3">
              <Skeleton className="h-64 w-full" rounded="control" />
              <p className="text-caption text-fg-muted">{t("Loading preview…")}</p>
            </div>
          ) : error ? (
            <div className="flex max-w-md flex-col items-center gap-2 text-center">
              <WarningCircle size={28} className="text-destructive" />
              <p className="text-body font-medium text-fg">{t("Couldn't load preview")}</p>
              <p className="text-caption text-fg-muted">{error}</p>
            </div>
          ) : url && image ? (
            <img
              src={url}
              alt={entry.display_name}
              className="max-h-[72vh] max-w-full rounded-control object-contain shadow-card"
            />
          ) : url && pdf ? (
            <iframe
              src={url}
              title={entry.display_name}
              className="h-[72vh] w-full rounded-control border border-border bg-white"
            />
          ) : url ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <p className="text-body text-fg-muted">
                {t("Inline preview is not available for this file format.")}
              </p>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-control bg-accent px-3.5 py-2 text-caption font-medium text-white transition hover:opacity-90"
              >
                <ArrowSquareOut size={15} weight="bold" />
                {t("Open in new tab")}
              </a>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
