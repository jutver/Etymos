import { useEffect } from "react";
import { Trash, Warning, X } from "@phosphor-icons/react";
import {
  formatStorageBytes,
  type StorageCategory,
  type StoredFileEntry,
} from "@etymos/shared";
import { StatusBadge } from "../../components/StatusBadge";
import { t, tn, tr } from "../../lib/i18n";

interface DeleteStorageFilesDialogProps {
  targets: StoredFileEntry[];
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}

const CATEGORY_LABELS: Record<StorageCategory, string> = {
  documents: tr("Documents"),
  verification: tr("Verification images"),
  support: tr("Support files"),
  feedback: tr("Feedback uploads"),
  announcements: tr("Announcement images"),
};

const CATEGORY_TONES: Record<
  StorageCategory,
  "neutral" | "accent" | "destructive" | "warning" | "info" | "success"
> = {
  documents: "accent",
  verification: "info",
  support: "warning",
  feedback: "success",
  announcements: "neutral",
};

const IMPACT_NOTES: Record<StorageCategory, string> = {
  documents: tr(
    "Document reports, scores, passages, and history remain accessible with a missing-file notice.",
  ),
  verification: tr(
    "Verification requests, review history, and student verified status stay intact with a file-deleted marker.",
  ),
  support: tr(
    "Support tickets and conversation threads stay intact with a removed-file indicator.",
  ),
  feedback: tr(
    "Feedback submissions stay intact and immutable with a removed-file indicator.",
  ),
  announcements: tr(
    "Announcement records stay intact; any active image-only pop-up will be automatically deactivated.",
  ),
};

const MAX_SHOWN_NAMES = 5;

export function DeleteStorageFilesDialog({
  targets,
  pending,
  error,
  onCancel,
  onConfirm,
}: DeleteStorageFilesDialogProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !pending) onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel, pending]);

  if (targets.length === 0) return null;

  const isSingle = targets.length === 1;
  const single = isSingle ? targets[0]! : null;
  const totalBytes = targets.reduce((sum, item) => sum + (item.size_bytes || 0), 0);
  const categories = [...new Set(targets.map((item) => item.category))];
  const hasOrphans = targets.some((item) => item.hygiene_group === "orphaned");
  const shown = targets.slice(0, MAX_SHOWN_NAMES);
  const remaining = Math.max(0, targets.length - shown.length);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 sm:p-6"
      onClick={() => !pending && onCancel()}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-lg overflow-hidden rounded-card border border-border bg-surface shadow-pop"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Trash size={17} weight="bold" className="text-destructive" />
            <p className="text-body font-semibold text-fg">
              {isSingle
                ? t("Delete stored file?")
                : tn(targets.length, "Delete {{count}} stored file?", "Delete {{count}} stored files?")}
            </p>
          </div>
          <button
            type="button"
            disabled={pending}
            onClick={onCancel}
            title={t("Close")}
            className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-control text-fg-muted transition hover:bg-surface-raised active:scale-95 disabled:opacity-40"
          >
            <X size={16} weight="bold" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Summary metrics */}
          <div className="grid grid-cols-2 gap-3 rounded-control border border-border bg-surface-muted/60 p-3">
            <div>
              <p className="text-micro uppercase tracking-wider text-fg-subtle">
                {t("Files to delete")}
              </p>
              <p className="mt-0.5 font-mono text-h2 font-semibold tabular-nums text-fg">
                {targets.length}
              </p>
            </div>
            <div>
              <p className="text-micro uppercase tracking-wider text-fg-subtle">
                {t("Space to reclaim")}
              </p>
              <p className="mt-0.5 font-mono text-h2 font-semibold tabular-nums text-fg">
                {formatStorageBytes(totalBytes)}
              </p>
            </div>
          </div>

          {/* Affected categories */}
          <div className="flex flex-wrap items-center gap-1.5">
            {categories.map((cat) => (
              <StatusBadge
                key={cat}
                label={CATEGORY_LABELS[cat]}
                tone={CATEGORY_TONES[cat]}
                capitalize={false}
              />
            ))}
          </div>

          {/* File list / single file details */}
          {single ? (
            <div className="rounded-control border border-border bg-surface p-3 text-caption">
              <p className="truncate font-medium text-fg" title={single.display_name}>
                {single.display_name}
              </p>
              <p className="mt-0.5 truncate text-fg-muted">
                {t("Owner")}:{" "}
                {single.owner_name || single.owner_email || (single.owner_kind === "deleted_user" ? t("Deleted user") : single.owner_kind === "admin" ? t("Admin") : t("Unknown owner"))}
              </p>
            </div>
          ) : (
            <ul className="space-y-1 rounded-control border border-border bg-surface p-3 text-caption">
              {shown.map((item) => (
                <li
                  key={`${item.bucket_id}:${item.storage_path}`}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="truncate font-medium text-fg" title={item.display_name}>
                    {item.display_name}
                  </span>
                  <span className="shrink-0 font-mono tabular-nums text-fg-subtle">
                    {formatStorageBytes(item.size_bytes)}
                  </span>
                </li>
              ))}
              {remaining > 0 && (
                <li className="pt-1 text-fg-subtle">
                  {t("+{{count}} more files", { count: remaining })}
                </li>
              )}
            </ul>
          )}

          {/* File-only preservation impact */}
          <div className="space-y-1.5 rounded-control border border-border bg-surface-muted/40 p-3 text-caption text-fg-muted">
            <p className="font-semibold text-fg">
              {t("Only the stored binary files will be removed:")}
            </p>
            <ul className="list-disc space-y-1 pl-4">
              {categories.map((cat) => (
                <li key={cat}>{t(IMPACT_NOTES[cat])}</li>
              ))}
              {hasOrphans && (
                <li>{t("Orphaned files with no parent record will simply be removed.")}</li>
              )}
            </ul>
          </div>

          {/* Irreversible warning */}
          <div className="flex items-start gap-2 rounded-control border border-destructive/30 bg-destructive-bg/50 px-3 py-2.5 text-caption text-destructive">
            <Warning size={16} weight="fill" className="mt-0.5 shrink-0" />
            <span>
              {t("Permanent file deletion cannot be undone. This action is recorded in Admin actions.")}
            </span>
          </div>

          {error && <p className="text-caption font-medium text-destructive">{error}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={pending}
              onClick={onCancel}
              className="cursor-pointer rounded-control border border-border px-3.5 py-1.5 text-caption font-medium text-fg-muted transition hover:bg-surface-raised active:scale-95 disabled:opacity-50"
            >
              {t("Cancel")}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={onConfirm}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border border-destructive/40 bg-destructive px-3.5 py-1.5 text-caption font-medium text-white transition hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Trash size={14} weight="bold" />
              {pending ? t("Deleting…") : t("Delete permanently")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
