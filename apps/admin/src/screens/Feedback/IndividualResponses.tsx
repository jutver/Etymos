import { useState } from "react";
import { ArrowSquareOut, CaretDown, CaretRight, Paperclip } from "@phosphor-icons/react";
import {
  formatAnswerForDisplay,
  formatFileSize,
  pickBilingual,
  type AdminFeedbackSubmissionsPage,
  type FeedbackLanguage,
  type FeedbackSubmissionAnswer,
} from "@etymos/shared";
import { StatusBadge } from "../../components/StatusBadge";
import {
  friendlyFeedbackAdminError,
  getAdminSubmissionAnswers,
  getFeedbackFileSignedUrl,
} from "../../lib/feedbackQueries";
import { currentLocale, getLanguage, t, tr } from "../../lib/i18n";
import { planLabel } from "../../lib/plans";
import { pushToast } from "../../lib/toast";

interface IndividualResponsesProps {
  page: AdminFeedbackSubmissionsPage;
  currentPage: number;
  pageSize: number;
  onPageChange: (nextPage: number) => void;
}

export function IndividualResponses({
  page,
  currentPage,
  pageSize,
  onPageChange,
}: IndividualResponsesProps) {
  const lang = getLanguage() as FeedbackLanguage;
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [answersById, setAnswersById] = useState<Record<string, FeedbackSubmissionAnswer[]>>({});
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [openingPath, setOpeningPath] = useState<string | null>(null);

  const totalPages = Math.max(1, Math.ceil(page.total / pageSize));

  async function handleOpenFile(storagePath: string) {
    setOpeningPath(storagePath);
    try {
      const url = await getFeedbackFileSignedUrl(storagePath);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      pushToast({ kind: "error", title: friendlyFeedbackAdminError(err) });
    } finally {
      setOpeningPath((prev) => (prev === storagePath ? null : prev));
    }
  }

  async function toggleRow(submissionId: string) {
    if (expandedId === submissionId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(submissionId);
    setDetailError(null);
    if (answersById[submissionId]) return;

    setLoadingId(submissionId);
    try {
      const rows = await getAdminSubmissionAnswers(submissionId);
      setAnswersById((prev) => ({ ...prev, [submissionId]: rows }));
    } catch (err) {
      setDetailError(friendlyFeedbackAdminError(err));
    } finally {
      setLoadingId(null);
    }
  }

  if (page.rows.length === 0) {
    return (
      <div className="rounded-card border border-dashed border-border bg-surface p-8 text-center">
        <p className="text-body font-semibold text-fg">{t("No individual submissions yet")}</p>
        <p className="mt-1 text-caption text-fg-muted">
          {t("Try widening your date range or search query.")}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="divide-y divide-border overflow-hidden rounded-card border border-border bg-surface shadow-card">
        {page.rows.map((sub) => {
          const isOpen = expandedId === sub.id;
          const answers = answersById[sub.id];
          const ctx = sub.customer_context;
          const submittedAt = new Date(sub.created_at).toLocaleString(currentLocale(), {
            dateStyle: "medium",
            timeStyle: "short",
          });

          return (
            <div key={sub.id}>
              <button
                type="button"
                onClick={() => toggleRow(sub.id)}
                aria-expanded={isOpen}
                className="flex w-full cursor-pointer flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-surface-raised"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {isOpen ? (
                    <CaretDown size={15} className="shrink-0 text-fg-subtle" />
                  ) : (
                    <CaretRight size={15} className="shrink-0 text-fg-subtle" />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-body font-semibold text-fg">
                      {sub.submitter_name ? `${sub.submitter_name} (${sub.submitter_email})` : sub.submitter_email}
                    </p>
                    <p className="mt-0.5 text-caption text-fg-muted">
                      {submittedAt} ·{" "}
                      {t("{{answered}} of {{total}} answered", {
                        answered: sub.answer_count,
                        total: sub.question_count,
                      })}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge label={planLabel(ctx?.effective_plan ?? "free")} tone="accent" />
                  {ctx?.spent_pack && (
                    <StatusBadge label={tr("Spent check bundle")} tone="success" capitalize={false} />
                  )}
                  {ctx?.purchased_pack && !ctx?.spent_pack && (
                    <StatusBadge label={tr("Purchased check bundle")} tone="info" capitalize={false} />
                  )}
                </div>
              </button>

              {isOpen && (
                <div className="border-t border-border bg-surface-muted/50 px-5 py-4">
                  {loadingId === sub.id ? (
                    <p className="text-caption text-fg-muted">{t("Loading…")}</p>
                  ) : detailError && !answers ? (
                    <p className="text-caption text-destructive">{detailError}</p>
                  ) : !answers || answers.length === 0 ? (
                    <p className="text-caption text-fg-muted">{t("No recorded answers.")}</p>
                  ) : (
                    <dl className="space-y-3">
                      {answers.map((ans) => {
                        const qPrompt = pickBilingual(
                          ans.question_snapshot.prompt,
                          ans.question_snapshot.prompt_vi,
                          lang,
                        );
                        const val = formatAnswerForDisplay(ans, lang);
                        const storagePath = ans.answer_value.storage_path;
                        const isFile = ans.question_type === "file_upload" && ans.is_answered && Boolean(storagePath);
                        const isOpening = Boolean(storagePath && openingPath === storagePath);
                        return (
                          <div key={ans.id} className="rounded-control border border-border bg-surface p-3">
                            <dt className="text-caption font-semibold text-fg">{qPrompt}</dt>
                            <dd className="mt-1 whitespace-pre-line text-body text-fg-muted">
                              {isFile && storagePath ? (
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-fg">
                                    <Paperclip size={15} className="shrink-0 text-fg-subtle" />
                                    <span className="truncate">{ans.answer_value.file_name}</span>
                                    {typeof ans.answer_value.size_bytes === "number" && (
                                      <span className="shrink-0 text-caption font-normal text-fg-subtle">
                                        ({formatFileSize(ans.answer_value.size_bytes)})
                                      </span>
                                    )}
                                  </span>
                                  {ans.file_deleted_at ? (
                                    <span className="inline-flex shrink-0 items-center rounded-full bg-surface-raised px-2.5 py-0.5 text-caption text-fg-subtle">
                                      {t("File removed")}
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isOpening}
                                      onClick={() => handleOpenFile(storagePath)}
                                      className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-control border border-border bg-surface-muted px-2.5 py-1 text-caption font-medium text-fg transition hover:bg-surface-raised disabled:opacity-60"
                                    >
                                      <ArrowSquareOut size={14} weight="bold" />
                                      {isOpening ? t("Opening…") : t("Open file")}
                                    </button>
                                  )}
                                </div>
                              ) : ans.is_answered && val ? (
                                val
                              ) : (
                                <span className="italic">{t("Skipped")}</span>
                              )}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-caption text-fg-muted">
          <span>
            {t("Page {{page}} of {{total}}", { page: currentPage + 1, total: totalPages })}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage === 0}
              onClick={() => onPageChange(currentPage - 1)}
              className="cursor-pointer rounded-control border border-border bg-surface px-3 py-1.5 font-medium text-fg transition hover:bg-surface-raised disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t("Previous")}
            </button>
            <button
              type="button"
              disabled={currentPage + 1 >= totalPages}
              onClick={() => onPageChange(currentPage + 1)}
              className="cursor-pointer rounded-control border border-border bg-surface px-3 py-1.5 font-medium text-fg transition hover:bg-surface-raised disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t("Next")}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
