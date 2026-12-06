import { useState } from "react";
import { ArrowSquareOut, ChatCenteredText, Paperclip, Star, Users } from "@phosphor-icons/react";
import {
  formatFileSize,
  pickBilingual,
  type AdminFeedbackQuestionSummary,
  type AdminFeedbackSummary,
  type FeedbackLanguage,
} from "@etymos/shared";
import { StatCard } from "../../components/StatCard";
import { StatusBadge } from "../../components/StatusBadge";
import { friendlyFeedbackAdminError, getFeedbackFileSignedUrl } from "../../lib/feedbackQueries";
import { currentLocale, getLanguage, t, tr } from "../../lib/i18n";
import { pushToast } from "../../lib/toast";
import { summarizeQuestionAudience } from "./AudienceEditor";
import { QUESTION_TYPE_LABELS } from "./QuestionCard";

function QuestionSummaryCard({ q }: { q: AdminFeedbackQuestionSummary }) {
  const lang = getLanguage() as FeedbackLanguage;
  const [openingPath, setOpeningPath] = useState<string | null>(null);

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
  const promptText = pickBilingual(q.prompt, q.prompt_vi, lang);
  const audienceLabel = summarizeQuestionAudience(
    q.audience_mode,
    q.audience_plans,
    q.audience_segments,
    q.audience_emails_count,
  );

  return (
    <section className="rounded-card border border-border bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-body font-semibold text-fg">{promptText}</h3>
            {q.is_archived && <StatusBadge label={tr("Archived")} tone="neutral" />}
            {q.type_changed && <StatusBadge label={tr("Previous question type")} tone="warning" capitalize={false} />}
          </div>
          <p className="mt-1 text-caption text-fg-muted">
            {t(QUESTION_TYPE_LABELS[q.question_type])} ·{" "}
            {t("{{answered}} answered ({{presented}} shown)", {
              answered: q.answered_count,
              presented: q.presented_count,
            })}{" "}
            · {audienceLabel}
          </p>
        </div>
      </div>

      {q.answered_count === 0 ? (
        <p className="mt-4 text-caption italic text-fg-subtle">
          {t("No answers recorded for this question yet.")}
        </p>
      ) : (
        <div className="mt-4">
          {q.option_counts && (
            <div className="space-y-2.5">
              {q.option_counts.map((opt) => {
                const label = pickBilingual(opt.label, opt.label_vi, lang) || opt.id;
                return (
                  <div key={opt.id} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-caption">
                      <span className="truncate font-medium text-fg">{label}</span>
                      <span className="shrink-0 font-mono text-fg-muted">
                        {opt.count} ({opt.pct}%)
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-surface-raised">
                      <div
                        className="h-full rounded-full bg-accent transition-[width]"
                        style={{ width: `${Math.min(100, Math.max(0, opt.pct))}%` }}
                      />
                    </div>
                  </div>
                );
              })}

              {q.other_count > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-baseline justify-between gap-2 text-caption">
                    <span className="font-medium text-fg">{t("Other")}</span>
                    <span className="font-mono text-fg-muted">
                      {q.other_count} ({q.other_pct}%)
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-surface-raised">
                    <div
                      className="h-full rounded-full bg-info transition-[width]"
                      style={{ width: `${Math.min(100, Math.max(0, q.other_pct))}%` }}
                    />
                  </div>
                  {q.other_samples.length > 0 && (
                    <ul className="max-h-36 space-y-1 overflow-y-auto rounded-control border border-border bg-surface-muted p-2.5 text-caption text-fg-muted">
                      {q.other_samples.map((txt, idx) => (
                        <li key={idx} className="border-b border-border/60 pb-1 last:border-b-0 last:pb-0">
                          {txt}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          {q.scale_distribution && (
            <div className="space-y-3">
              {q.scale_average !== null && (
                <div className="inline-flex items-center gap-2 rounded-control bg-surface-muted px-3 py-1.5 text-caption">
                  {q.question_type === "star_rating" && (
                    <Star size={15} weight="fill" className="text-warning" />
                  )}
                  <span className="text-fg-muted">{t("Average")}:</span>
                  <span className="font-mono font-semibold text-fg">{q.scale_average}</span>
                </div>
              )}
              <div className="space-y-2">
                {q.scale_distribution.map((bucket) => (
                  <div key={bucket.value} className="flex items-center gap-3 text-caption">
                    <span className="w-8 font-mono font-medium text-fg">{bucket.value}</span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-raised">
                      <div
                        className="h-full rounded-full bg-accent transition-[width]"
                        style={{ width: `${Math.min(100, Math.max(0, bucket.pct))}%` }}
                      />
                    </div>
                    <span className="w-20 text-right font-mono text-fg-muted">
                      {bucket.count} ({bucket.pct}%)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {q.text_answers && (
            <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {q.text_answers.map((entry) => (
                <li
                  key={`${entry.submission_id}-${entry.created_at}`}
                  className="rounded-control border border-border bg-surface-muted p-3"
                >
                  <p className="whitespace-pre-line text-body text-fg">{entry.text}</p>
                  <p className="mt-1 text-micro text-fg-subtle">
                    {entry.submitter_email} ·{" "}
                    {new Date(entry.created_at).toLocaleString(currentLocale(), {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                  </p>
                </li>
              ))}
            </ul>
          )}

          {q.file_answers && (
            <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {q.file_answers.map((entry) => {
                const isOpening = openingPath === entry.storage_path;
                return (
                  <li
                    key={`${entry.submission_id}-${entry.storage_path}`}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border bg-surface-muted p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="flex items-center gap-1.5 truncate text-body font-medium text-fg">
                        <Paperclip size={15} className="shrink-0 text-fg-subtle" />
                        <span className="truncate">{entry.file_name}</span>
                      </p>
                      <p className="mt-0.5 text-micro text-fg-subtle">
                        {formatFileSize(entry.size_bytes)} · {entry.submitter_email} ·{" "}
                        {new Date(entry.created_at).toLocaleString(currentLocale(), {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </p>
                    </div>
                    {entry.file_deleted_at ? (
                      <span className="inline-flex shrink-0 items-center rounded-full bg-surface-raised px-2.5 py-1 text-caption text-fg-subtle">
                        {t("File removed")}
                      </span>
                    ) : (
                      entry.storage_path && (
                        <button
                          type="button"
                          disabled={isOpening}
                          onClick={() => handleOpenFile(entry.storage_path)}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-control border border-border bg-surface px-2.5 py-1.5 text-caption font-medium text-fg transition hover:bg-surface-raised disabled:opacity-60"
                        >
                          <ArrowSquareOut size={14} weight="bold" />
                          {isOpening ? t("Opening…") : t("Open file")}
                        </button>
                      )
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

export function ResponseSummary({ summary }: { summary: AdminFeedbackSummary }) {
  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard
          label={tr("Total submissions")}
          value={summary.total_submissions.toLocaleString()}
          icon={ChatCenteredText}
        />
        <StatCard
          label={tr("Unique respondents")}
          value={summary.unique_respondents.toLocaleString()}
          icon={Users}
        />
      </div>

      {summary.questions.length === 0 ? (
        <div className="rounded-card border border-dashed border-border bg-surface p-8 text-center">
          <p className="text-body font-semibold text-fg">{t("No responses matching these filters")}</p>
          <p className="mt-1 text-caption text-fg-muted">
            {t("Submitted answers will be summarized per question here.")}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {summary.questions.map((q, idx) => (
            <QuestionSummaryCard
              key={`${q.question_id ?? "deleted"}-${q.question_type}-${idx}`}
              q={q}
            />
          ))}
        </div>
      )}
    </div>
  );
}
