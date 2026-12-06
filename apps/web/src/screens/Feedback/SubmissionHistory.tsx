import { useEffect, useMemo, useState } from "react";
import {
  ArrowSquareOut,
  CaretDown,
  CaretRight,
  ClockCounterClockwise,
  LockSimple,
  Paperclip,
  WarningCircle,
} from "@phosphor-icons/react";
import {
  formatAnswerForDisplay,
  formatFileSize,
  pickBilingual,
  type FeedbackLanguage,
  type FeedbackSubmissionAnswer,
  type FeedbackSubmissionSummary,
} from "@etymos/shared";
import { Skeleton } from "../../components/ui/Skeleton";
import {
  friendlyFeedbackWebError,
  getMyFeedbackFileSignedUrl,
  getMyFeedbackSubmissionAnswers,
  listMyFeedbackSubmissions,
} from "../../lib/feedbackQueries";
import { currentLocale, getLanguage, t } from "../../lib/i18n";
import { useAppStore } from "../../lib/store";

export function SubmissionHistory({ refreshSignal }: { refreshSignal: number }) {
  const lang = getLanguage() as FeedbackLanguage;
  const pushToast = useAppStore((s) => s.pushToast);
  const [submissions, setSubmissions] = useState<FeedbackSubmissionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [answersById, setAnswersById] = useState<Record<string, FeedbackSubmissionAnswer[]>>({});
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [openingPath, setOpeningPath] = useState<string | null>(null);
  const [selectedFormFilter, setSelectedFormFilter] = useState<number | "all">("all");

  const distinctForms = useMemo(() => {
    if (!submissions) return [];
    const seen = new Map<number, string>();
    for (const sub of submissions) {
      if (seen.has(sub.form_id)) continue;
      const title =
        pickBilingual(sub.form_snapshot?.title, sub.form_snapshot?.title_vi, lang) ||
        t("Form #{{id}}", { id: sub.form_id });
      seen.set(sub.form_id, title);
    }
    return Array.from(seen.entries()).map(([id, title]) => ({ id, title }));
  }, [submissions, lang]);

  const filteredSubmissions = useMemo(() => {
    if (!submissions) return [];
    if (selectedFormFilter === "all") return submissions;
    return submissions.filter((s) => s.form_id === selectedFormFilter);
  }, [submissions, selectedFormFilter]);

  async function handleOpenFile(storagePath: string) {
    setOpeningPath(storagePath);
    try {
      const url = await getMyFeedbackFileSignedUrl(storagePath);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (err) {
      pushToast({ kind: "error", title: friendlyFeedbackWebError(err) });
    } finally {
      setOpeningPath((prev) => (prev === storagePath ? null : prev));
    }
  }

  useEffect(() => {
    let cancelled = false;
    listMyFeedbackSubmissions()
      .then((rows) => {
        if (!cancelled) {
          setSubmissions(rows);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(friendlyFeedbackWebError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [refreshSignal]);

  async function toggleExpand(submissionId: string) {
    if (expandedId === submissionId) {
      setExpandedId(null);
      return;
    }
    setExpandedId(submissionId);
    setDetailError(null);
    if (answersById[submissionId]) return;

    setLoadingDetailId(submissionId);
    try {
      const rows = await getMyFeedbackSubmissionAnswers(submissionId);
      setAnswersById((prev) => ({ ...prev, [submissionId]: rows }));
    } catch (err) {
      setDetailError(friendlyFeedbackWebError(err));
    } finally {
      setLoadingDetailId(null);
    }
  }

  if (error) {
    return (
      <div className="flex items-start gap-3 rounded-[var(--radius-card)] border border-severity-high-line bg-severity-high-bg px-4 py-3.5 text-sm text-severity-high">
        <WarningCircle size={20} weight="fill" className="mt-0.5 shrink-0" />
        <p>{error}</p>
      </div>
    );
  }

  if (!submissions) {
    return (
      <div role="status" aria-busy="true" className="space-y-3">
        <span className="sr-only">{t("Loading…")}</span>
        {[0, 1].map((i) => (
          <div
            key={i}
            aria-hidden="true"
            className="studio-card rounded-[var(--radius-card-lg)] border border-line bg-white p-5"
          >
            <Skeleton className="h-4 w-1/2" />
            <Skeleton className="mt-2 h-3 w-1/3" />
          </div>
        ))}
      </div>
    );
  }

  if (submissions.length === 0) {
    return (
      <div className="flex flex-col items-center rounded-[var(--radius-card-lg)] border border-dashed border-line bg-white px-6 py-12 text-center">
        <ClockCounterClockwise size={28} className="text-ink-300" />
        <p className="mt-3 text-sm font-semibold text-navy-900">{t("No previous submissions yet")}</p>
        <p className="mt-1 text-sm text-ink-500">
          {t("Your submitted feedback responses will appear here in read-only mode.")}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-card)] border border-line bg-white px-4 py-2.5 text-xs text-ink-500">
        <div className="flex items-center gap-2">
          <LockSimple size={15} weight="bold" className="shrink-0 text-ink-400" />
          <span>{t("Previous submissions are read-only and cannot be edited or deleted.")}</span>
        </div>

        {distinctForms.length >= 2 && (
          <div className="relative">
            <select
              aria-label={t("Filter by form")}
              value={selectedFormFilter}
              onChange={(e) => {
                const v = e.target.value;
                setSelectedFormFilter(v === "all" ? "all" : Number(v));
              }}
              className="h-8 cursor-pointer appearance-none rounded-[var(--radius-control)] border border-line bg-white pl-3 pr-8 text-xs font-medium text-navy-900 focus:border-brand-500 focus:outline-none"
            >
              <option value="all">{t("All forms")}</option>
              {distinctForms.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title}
                </option>
              ))}
            </select>
            <CaretDown
              size={13}
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-400"
            />
          </div>
        )}
      </div>

      {filteredSubmissions.map((sub) => {
        const isOpen = expandedId === sub.id;
        const answers = answersById[sub.id];
        const snapshotTitle = pickBilingual(
          sub.form_snapshot?.title,
          sub.form_snapshot?.title_vi,
          lang,
        );
        const submittedAt = new Date(sub.created_at).toLocaleString(currentLocale(), {
          dateStyle: "medium",
          timeStyle: "short",
        });

        return (
          <section
            key={sub.id}
            className="studio-card overflow-hidden rounded-[var(--radius-card-lg)] border border-line bg-white"
          >
            <button
              type="button"
              onClick={() => toggleExpand(sub.id)}
              aria-expanded={isOpen}
              className="flex w-full cursor-pointer items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-surface-tint"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-navy-900">
                  {snapshotTitle || t("Feedback submission")}
                </p>
                <p className="mt-0.5 text-xs text-ink-500">
                  {t("Submitted {{when}}", { when: submittedAt })} ·{" "}
                  {t("{{answered}} of {{total}} answered", {
                    answered: sub.answer_count,
                    total: sub.question_count,
                  })}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {snapshotTitle && (
                  <span className="hidden max-w-[180px] truncate rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-navy-900 sm:inline-flex">
                    {snapshotTitle}
                  </span>
                )}
                <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-ink-500">
                  <LockSimple size={12} weight="bold" />
                  {t("Read-only")}
                </span>
                {isOpen ? (
                  <CaretDown size={16} className="text-ink-400" />
                ) : (
                  <CaretRight size={16} className="text-ink-400" />
                )}
              </div>
            </button>

            {isOpen && (
              <div className="border-t border-line bg-surface-tint/60 px-5 py-4">
                {loadingDetailId === sub.id ? (
                  <div className="space-y-2.5">
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-4 w-1/2" />
                  </div>
                ) : detailError && !answers ? (
                  <p className="text-xs text-severity-high">{detailError}</p>
                ) : !answers || answers.length === 0 ? (
                  <p className="text-xs text-ink-500">{t("No recorded answers in this submission.")}</p>
                ) : (
                  <dl className="space-y-4">
                    {answers.map((ans) => {
                      const qPrompt = pickBilingual(
                        ans.question_snapshot.prompt,
                        ans.question_snapshot.prompt_vi,
                        lang,
                      );
                      const displayVal = formatAnswerForDisplay(ans, lang);
                      const storagePath = ans.answer_value.storage_path;
                      const isFile =
                        ans.question_type === "file_upload" && ans.is_answered && Boolean(storagePath);
                      const isOpening = Boolean(storagePath && openingPath === storagePath);
                      return (
                        <div key={ans.id} className="rounded-[var(--radius-card)] border border-line bg-white p-3.5">
                          <dt className="text-sm font-medium text-navy-900">{qPrompt}</dt>
                          <dd className="mt-1.5 whitespace-pre-line text-sm text-ink-700">
                            {isFile && storagePath ? (
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-navy-900">
                                  <Paperclip size={15} className="shrink-0 text-brand-500" />
                                  <span className="truncate">{ans.answer_value.file_name}</span>
                                  {typeof ans.answer_value.size_bytes === "number" && (
                                    <span className="shrink-0 text-xs font-normal text-ink-500">
                                      ({formatFileSize(ans.answer_value.size_bytes)})
                                    </span>
                                  )}
                                </span>
                                {ans.file_deleted_at ? (
                                  <span className="inline-flex shrink-0 items-center rounded-full bg-surface-muted px-2.5 py-0.5 text-xs text-ink-500">
                                    {t("File removed")}
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isOpening}
                                    onClick={() => handleOpenFile(storagePath)}
                                    className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-input)] border border-line bg-surface-tint px-2.5 py-1 text-xs font-medium text-navy-900 transition hover:bg-surface-muted disabled:opacity-60"
                                  >
                                    <ArrowSquareOut size={13} weight="bold" />
                                    {isOpening ? t("Opening…") : t("Open file")}
                                  </button>
                                )}
                              </div>
                            ) : ans.is_answered && displayVal ? (
                              displayVal
                            ) : (
                              <span className="italic text-ink-400">{t("Skipped")}</span>
                            )}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                )}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
