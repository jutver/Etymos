import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Archive,
  ArrowCounterClockwise,
  ArrowDown,
  ArrowUp,
  Copy,
  DownloadSimple,
  FileXls,
  PencilSimple,
  Plus,
  Trash,
} from "@phosphor-icons/react";
import {
  computeFeedbackWindowStatus,
  pickBilingual,
  type AdminFeedbackFormListItem,
  type FeedbackLanguage,
} from "@etymos/shared";
import { ListItemsSkeleton } from "../../components/Skeleton";
import { StatusBadge } from "../../components/StatusBadge";
import { Switch } from "../../components/Switch";
import {
  archiveAdminFeedbackForm,
  createAdminFeedbackForm,
  deleteAdminFeedbackForm,
  duplicateAdminFeedbackForm,
  friendlyFeedbackAdminError,
  listAdminFeedbackForms,
  reorderAdminFeedbackForms,
  setAdminFeedbackVisibility,
} from "../../lib/feedbackQueries";
import { downloadFeedbackXlsxTemplate } from "../../lib/feedbackXlsxIO";
import { currentLocale, getLanguage, t, tr } from "../../lib/i18n";
import { pushToast } from "../../lib/toast";
import { XlsxImportModal, type XlsxImportConfirmPayload } from "./XlsxImportModal";

function formatUpdated(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString(currentLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default function FeedbackListPage() {
  const lang = getLanguage() as FeedbackLanguage;
  const navigate = useNavigate();
  const [forms, setForms] = useState<AdminFeedbackFormListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AdminFeedbackFormListItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [xlsxModalOpen, setXlsxModalOpen] = useState(false);
  const [creatingFromXlsx, setCreatingFromXlsx] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);

  const loadForms = useCallback(async () => {
    setError(null);
    try {
      const items = await listAdminFeedbackForms(true);
      setForms(items);
    } catch (err) {
      setError(friendlyFeedbackAdminError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadForms();
  }, [loadForms]);

  const activeForms = useMemo(() => forms.filter((f) => !f.is_archived), [forms]);
  const archivedCount = useMemo(() => forms.filter((f) => f.is_archived).length, [forms]);
  const displayedForms = useMemo(
    () => (showArchived ? forms : activeForms),
    [forms, activeForms, showArchived],
  );

  async function handleToggleVisibility(item: AdminFeedbackFormListItem, nextVisible: boolean) {
    setBusyId(item.id);
    try {
      const updated = await setAdminFeedbackVisibility(item.id, nextVisible);
      setForms((prev) =>
        prev.map((f) => (f.id === item.id ? { ...f, is_visible: updated.is_visible } : f)),
      );
      pushToast({
        kind: "success",
        title: updated.is_visible
          ? t("Feedback section is now visible to users")
          : t("Feedback section is now hidden from users"),
      });
    } catch (err) {
      pushToast({ kind: "error", title: friendlyFeedbackAdminError(err) });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDuplicate(item: AdminFeedbackFormListItem) {
    setBusyId(item.id);
    try {
      await duplicateAdminFeedbackForm(item.id);
      await loadForms();
      pushToast({ kind: "success", title: t("Feedback form duplicated as hidden draft") });
    } catch (err) {
      pushToast({ kind: "error", title: friendlyFeedbackAdminError(err) });
    } finally {
      setBusyId(null);
    }
  }

  async function handleArchive(item: AdminFeedbackFormListItem, archived: boolean) {
    setBusyId(item.id);
    try {
      await archiveAdminFeedbackForm(item.id, archived);
      await loadForms();
      pushToast({
        kind: "success",
        title: archived ? t("Feedback form archived") : t("Feedback form restored as hidden draft"),
      });
    } catch (err) {
      pushToast({ kind: "error", title: friendlyFeedbackAdminError(err) });
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setBusyId(deleteTarget.id);
    try {
      await deleteAdminFeedbackForm(deleteTarget.id);
      setDeleteTarget(null);
      await loadForms();
      pushToast({ kind: "success", title: t("Feedback form deleted") });
    } catch (err) {
      pushToast({ kind: "error", title: friendlyFeedbackAdminError(err) });
    } finally {
      setBusyId(null);
    }
  }

  async function handleMoveActive(index: number, delta: -1 | 1) {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= activeForms.length) return;
    const reordered = [...activeForms];
    const [moved] = reordered.splice(index, 1);
    if (!moved) return;
    reordered.splice(targetIdx, 0, moved);
    const ids = reordered.map((f) => f.id);
    setBusyId(moved.id);
    try {
      const next = await reorderAdminFeedbackForms(ids);
      setForms(next);
    } catch (err) {
      pushToast({ kind: "error", title: friendlyFeedbackAdminError(err) });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDownloadTemplate() {
    setDownloadingTemplate(true);
    try {
      await downloadFeedbackXlsxTemplate();
    } catch {
      pushToast({ kind: "error", title: t("Could not generate the .xlsx template.") });
    } finally {
      setDownloadingTemplate(false);
    }
  }

  async function handleCreateFromXlsx({ parsed }: XlsxImportConfirmPayload) {
    setCreatingFromXlsx(true);
    try {
      const s = parsed.formSettings;
      const created = await createAdminFeedbackForm({
        title: s.title ?? "",
        title_vi: s.title_vi ?? "",
        description: s.description ?? "",
        description_vi: s.description_vi ?? "",
        is_visible: false,
        opens_at: s.opens_at ?? null,
        closes_at: s.closes_at ?? null,
        allow_multiple_submissions: s.allow_multiple_submissions ?? true,
        audience_mode: s.audience_mode ?? "all",
        audience_plans: s.audience_plans ?? [],
        audience_segments: s.audience_segments ?? [],
        audience_emails: s.audience_emails ?? [],
        questions: parsed.questions,
        source: "xlsx_import",
      });
      setXlsxModalOpen(false);
      pushToast({
        kind: "success",
        title: t("Feedback form created from spreadsheet"),
      });
      navigate(`/feedback/${created.form.id}`);
    } catch (err) {
      pushToast({ kind: "error", title: friendlyFeedbackAdminError(err) });
    } finally {
      setCreatingFromXlsx(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-h1 font-semibold tracking-tight text-fg">{t("Feedback")}</h1>
          <p className="mt-1 text-caption text-fg-muted">
            {t("Manage multiple concurrent feedback forms, target audiences, and spreadsheet templates.")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {archivedCount > 0 && (
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-control border border-border bg-surface px-3 py-2 text-caption font-medium text-fg-muted">
              <input
                type="checkbox"
                checked={showArchived}
                onChange={(e) => setShowArchived(e.target.checked)}
                className="accent-accent"
              />
              {t("Show archived ({{count}})", { count: archivedCount })}
            </label>
          )}
          <button
            type="button"
            disabled={downloadingTemplate}
            onClick={handleDownloadTemplate}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border border-border bg-surface px-3.5 py-2 text-caption font-semibold text-fg transition hover:bg-surface-raised disabled:opacity-60"
          >
            <DownloadSimple size={16} weight="bold" />
            {t("Download .xlsx template")}
          </button>
          <button
            type="button"
            onClick={() => setXlsxModalOpen(true)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border border-border bg-surface px-3.5 py-2 text-caption font-semibold text-fg transition hover:bg-surface-raised"
          >
            <FileXls size={16} weight="bold" />
            {t("Create form from .xlsx")}
          </button>
          <Link
            to="/feedback/new"
            className="inline-flex items-center gap-1.5 rounded-control bg-accent px-4 py-2 text-caption font-semibold text-white transition hover:bg-accent-hover"
          >
            <Plus size={16} weight="bold" />
            {t("New form")}
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-control border border-destructive/40 bg-destructive-bg px-4 py-3 text-caption text-destructive">
          {error}
        </div>
      )}

      {loading ? (
        <ListItemsSkeleton count={3} />
      ) : displayedForms.length === 0 ? (
        <div className="rounded-card border border-dashed border-border bg-surface p-10 text-center">
          <p className="text-body font-semibold text-fg">{t("No feedback forms yet")}</p>
          <p className="mt-1 text-caption text-fg-muted">
            {t("Create your first feedback form to start collecting user responses.")}
          </p>
          <Link
            to="/feedback/new"
            className="mt-4 inline-flex items-center gap-1.5 rounded-control bg-accent px-4 py-2 text-caption font-semibold text-white transition hover:bg-accent-hover"
          >
            <Plus size={15} weight="bold" />
            {t("New form")}
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {displayedForms.map((item) => {
            const title = pickBilingual(item.title, item.title_vi, lang) || t("Untitled form");
            const desc = pickBilingual(item.description, item.description_vi, lang);
            const winStatus = computeFeedbackWindowStatus(item.opens_at, item.closes_at);
            const activeIdx = item.is_archived
              ? -1
              : activeForms.findIndex((f) => f.id === item.id);
            const busy = busyId === item.id;

            return (
              <article
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-border bg-surface p-4 shadow-card"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/feedback/${item.id}`}
                      className="text-body font-semibold text-fg hover:text-accent"
                    >
                      {title}
                    </Link>
                    {item.is_archived ? (
                      <StatusBadge label={tr("Archived")} tone="neutral" capitalize={false} />
                    ) : (
                      <StatusBadge
                        label={
                          item.is_visible
                            ? tr("Visible on user site")
                            : tr("Hidden from user site")
                        }
                        tone={item.is_visible ? "success" : "neutral"}
                        capitalize={false}
                      />
                    )}
                    {winStatus === "not_open_yet" && (
                      <StatusBadge label={tr("Scheduled")} tone="info" capitalize={false} />
                    )}
                    {winStatus === "closed" && (
                      <StatusBadge label={tr("Closed")} tone="warning" capitalize={false} />
                    )}
                    {!item.allow_multiple_submissions && (
                      <StatusBadge label={tr("1 response / user")} tone="neutral" capitalize={false} />
                    )}
                    {item.audience_mode === "targeted" && (
                      <StatusBadge label={tr("Targeted audience")} tone="info" capitalize={false} />
                    )}
                  </div>
                  {desc && <p className="mt-1 line-clamp-1 text-caption text-fg-muted">{desc}</p>}
                  <p className="mt-1.5 text-micro text-fg-subtle">
                    {t("{{questions}} question(s) · {{responses}} response(s) · Updated {{when}}", {
                      questions: item.question_count,
                      responses: item.total_submissions,
                      when: formatUpdated(item.updated_at),
                    })}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!item.is_archived && (
                    <div className="flex items-center gap-2 rounded-control border border-border bg-surface-muted/60 px-2.5 py-1">
                      <span className="text-micro font-medium text-fg-muted">
                        {t("Show")}
                      </span>
                      <Switch
                        checked={item.is_visible}
                        disabled={busy}
                        onChange={(next) => handleToggleVisibility(item, next)}
                      />
                    </div>
                  )}

                  {!item.is_archived && activeIdx >= 0 && (
                    <div className="flex items-center rounded-control border border-border bg-surface">
                      <button
                        type="button"
                        disabled={busy || activeIdx === 0}
                        onClick={() => handleMoveActive(activeIdx, -1)}
                        aria-label={t("Move form up")}
                        className="cursor-pointer p-1.5 text-fg-muted hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ArrowUp size={15} />
                      </button>
                      <button
                        type="button"
                        disabled={busy || activeIdx === activeForms.length - 1}
                        onClick={() => handleMoveActive(activeIdx, 1)}
                        aria-label={t("Move form down")}
                        className="cursor-pointer border-l border-border p-1.5 text-fg-muted hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ArrowDown size={15} />
                      </button>
                    </div>
                  )}

                  <Link
                    to={`/feedback/${item.id}`}
                    className="inline-flex items-center gap-1 rounded-control border border-border bg-surface px-2.5 py-1.5 text-caption font-medium text-fg transition hover:bg-surface-raised"
                  >
                    <PencilSimple size={14} weight="bold" />
                    {t("Edit")}
                  </Link>

                  <Link
                    to={`/feedback/${item.id}?tab=responses`}
                    className="inline-flex items-center gap-1 rounded-control border border-border bg-surface px-2.5 py-1.5 text-caption font-medium text-fg transition hover:bg-surface-raised"
                  >
                    {t("Responses")}
                    {item.total_submissions > 0 && (
                      <span className="rounded-full bg-surface-raised px-1.5 py-0.5 font-mono text-micro">
                        {item.total_submissions}
                      </span>
                    )}
                  </Link>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDuplicate(item)}
                    aria-label={t("Duplicate form")}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-control border border-border bg-surface px-2.5 py-1.5 text-caption font-medium text-fg-muted transition hover:bg-surface-raised hover:text-fg disabled:opacity-50"
                  >
                    <Copy size={14} weight="bold" />
                    {t("Duplicate")}
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleArchive(item, !item.is_archived)}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-control border border-border bg-surface px-2.5 py-1.5 text-caption font-medium text-fg-muted transition hover:bg-surface-raised hover:text-fg disabled:opacity-50"
                  >
                    {item.is_archived ? (
                      <>
                        <ArrowCounterClockwise size={14} weight="bold" />
                        {t("Restore")}
                      </>
                    ) : (
                      <>
                        <Archive size={14} weight="bold" />
                        {t("Archive")}
                      </>
                    )}
                  </button>

                  {item.total_submissions === 0 && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setDeleteTarget(item)}
                      aria-label={t("Delete form")}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-control border border-destructive/40 bg-surface px-2.5 py-1.5 text-caption font-medium text-destructive transition hover:bg-destructive-bg disabled:opacity-50"
                    >
                      <Trash size={14} weight="bold" />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md rounded-card border border-border bg-surface p-5 shadow-pop"
          >
            <h2 className="text-h2 font-semibold text-fg">{t("Delete feedback form?")}</h2>
            <p className="mt-2 text-caption text-fg-muted">
              {t("This permanently deletes \"{{title}}\" and its draft questions. This cannot be undone.", {
                title:
                  pickBilingual(deleteTarget.title, deleteTarget.title_vi, lang) ||
                  t("Untitled form"),
              })}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="cursor-pointer rounded-control border border-border px-3.5 py-1.5 text-caption font-medium text-fg hover:bg-surface-raised"
              >
                {t("Cancel")}
              </button>
              <button
                type="button"
                disabled={busyId === deleteTarget.id}
                onClick={handleConfirmDelete}
                className="cursor-pointer rounded-control bg-destructive px-3.5 py-1.5 text-caption font-semibold text-white hover:opacity-90 disabled:opacity-60"
              >
                {t("Delete")}
              </button>
            </div>
          </div>
        </div>
      )}
      <XlsxImportModal
        open={xlsxModalOpen}
        mode="create"
        busy={creatingFromXlsx}
        onClose={() => setXlsxModalOpen(false)}
        onConfirm={handleCreateFromXlsx}
      />
    </div>
  );
}
