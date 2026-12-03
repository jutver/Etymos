import { useEffect, useState } from "react";
import {
  ChatCenteredText,
  CheckCircle,
  Clock,
  ClockCounterClockwise,
  LockSimple,
  NotePencil,
} from "@phosphor-icons/react";
import { cn, pickBilingual, type FeedbackLanguage } from "@etymos/shared";
import { Button } from "../../components/ui/Button";
import { Skeleton } from "../../components/ui/Skeleton";
import { useFeedback } from "../../lib/feedback";
import { currentLocale, getLanguage, t, tr } from "../../lib/i18n";
import { FeedbackForm } from "./FeedbackForm";
import { SubmissionHistory } from "./SubmissionHistory";

type Tab = "submit" | "history";

function formatFeedbackDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return new Date(ms).toLocaleString(currentLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default function FeedbackPage() {
  const {
    loaded,
    is_visible,
    submission_status,
    past_submission_count,
    form,
    questions,
    refresh,
  } = useFeedback();

  const lang = getLanguage() as FeedbackLanguage;
  const [tab, setTab] = useState<Tab>("submit");
  const [historyRefreshSignal, setHistoryRefreshSignal] = useState(0);
  const [justSubmitted, setJustSubmitted] = useState(false);

  const hasEligibleQuestions = questions.length > 0;

  useEffect(() => {
    if (loaded && is_visible && !hasEligibleQuestions && past_submission_count > 0) {
      setTab("history");
    }
  }, [loaded, is_visible, hasEligibleQuestions, past_submission_count]);

  if (!loaded) {
    return (
      <div className="studio-page mx-auto max-w-3xl px-5 py-10 sm:px-8">
        <Skeleton className="h-8 w-44" />
        <Skeleton className="mt-2 h-4 w-72" />
        <div className="mt-6 space-y-4">
          <div className="studio-card rounded-[var(--radius-card-lg)] border border-line bg-white p-6">
            <Skeleton className="h-5 w-1/2" />
            <Skeleton className="mt-3 h-4 w-2/3" />
          </div>
          <div className="studio-card rounded-[var(--radius-card-lg)] border border-line bg-white p-6">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="mt-3 h-10 w-full" />
          </div>
        </div>
      </div>
    );
  }

  if (!is_visible) {
    return (
      <div className="studio-page mx-auto max-w-2xl px-5 py-14 sm:px-8">
        <div className="studio-card flex flex-col items-center rounded-[var(--radius-card-lg)] border border-line bg-white px-6 py-12 text-center">
          <LockSimple size={34} className="text-ink-300" />
          <h1 className="mt-4 text-lg font-semibold text-navy-900">
            {t("Feedback is currently unavailable")}
          </h1>
          <p className="mt-1.5 max-w-md text-sm text-ink-500">
            {t("This feedback section is not accepting responses right now.")}
          </p>
          <Button as="link" to="/upload" variant="outline" size="sm" className="mt-6">
            {t("Back to workspace")}
          </Button>
        </div>
      </div>
    );
  }

  if (!hasEligibleQuestions && past_submission_count === 0) {
    return (
      <div className="studio-page mx-auto max-w-2xl px-5 py-14 sm:px-8">
        <div className="studio-card flex flex-col items-center rounded-[var(--radius-card-lg)] border border-line bg-white px-6 py-12 text-center">
          <ChatCenteredText size={34} className="text-ink-300" />
          <h1 className="mt-4 text-lg font-semibold text-navy-900">
            {t("No feedback questions right now")}
          </h1>
          <p className="mt-1.5 max-w-md text-sm text-ink-500">
            {t("There are currently no active feedback questions that apply to your account.")}
          </p>
          <Button as="link" to="/upload" variant="outline" size="sm" className="mt-6">
            {t("Back to workspace")}
          </Button>
        </div>
      </div>
    );
  }

  const effectiveTab: Tab = hasEligibleQuestions ? tab : "history";
  const resolvedFormTitle = form ? pickBilingual(form.title, form.title_vi, lang) : "";
  const resolvedFormDesc = form ? pickBilingual(form.description, form.description_vi, lang) : "";

  return (
    <div className="studio-page mx-auto max-w-3xl px-5 py-10 sm:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-h1 font-bold tracking-tight text-navy-900">{t("Feedback")}</h1>
          <p className="mt-1.5 text-sm text-ink-500">
            {t("Share your experience or review the feedback you submitted earlier.")}
          </p>
        </div>
      </div>

      <div className="mt-6 flex items-center gap-1 border-b border-line">
        {hasEligibleQuestions && (
          <button
            type="button"
            onClick={() => setTab("submit")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors",
              effectiveTab === "submit"
                ? "border-brand-500 text-brand-500"
                : "border-transparent text-ink-500 hover:text-navy-900",
            )}
          >
            <NotePencil size={16} weight="bold" />
            {t(tr("Submit feedback"))}
          </button>
        )}
        <button
          type="button"
          onClick={() => setTab("history")}
          className={cn(
            "inline-flex cursor-pointer items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors",
            effectiveTab === "history"
              ? "border-brand-500 text-brand-500"
              : "border-transparent text-ink-500 hover:text-navy-900",
          )}
        >
          <ClockCounterClockwise size={16} weight="bold" />
          {t(tr("My submissions"))}
          {past_submission_count > 0 && (
            <span className="rounded-full bg-surface-muted px-2 py-0.5 font-mono text-xs text-ink-700">
              {past_submission_count}
            </span>
          )}
        </button>
      </div>

      {!hasEligibleQuestions && past_submission_count > 0 && (
        <div className="mt-5 rounded-[var(--radius-card)] border border-line bg-white px-4 py-3 text-sm text-ink-600">
          {t("No new feedback questions currently apply to your account, so you are viewing your previous submissions in read-only mode.")}
        </div>
      )}

      <div className="mt-6">
        {effectiveTab === "submit" && form ? (
          submission_status === "not_open_yet" ? (
            <div className="space-y-4">
              <div className="studio-card rounded-[var(--radius-card-lg)] border border-t-4 border-line border-t-brand-500 bg-white p-6">
                <h2 className="text-xl font-bold text-navy-900">{resolvedFormTitle}</h2>
                {resolvedFormDesc && (
                  <p className="mt-2 whitespace-pre-line text-sm text-ink-600">{resolvedFormDesc}</p>
                )}
                {(form.opens_at || form.closes_at) && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-500">
                    {form.opens_at && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-0.5">
                        <Clock size={13} className="shrink-0 text-ink-400" />
                        {t("Opens: {{when}}", { when: formatFeedbackDate(form.opens_at) })}
                      </span>
                    )}
                    {form.closes_at && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-0.5">
                        <Clock size={13} className="shrink-0 text-ink-400" />
                        {t("Closes: {{when}}", { when: formatFeedbackDate(form.closes_at) })}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div className="studio-card rounded-[var(--radius-card-lg)] border border-line bg-white p-8 text-center">
                <Clock size={36} className="mx-auto text-brand-500" />
                <h3 className="mt-3 text-lg font-semibold text-navy-900">
                  {t("Submissions are not open yet")}
                </h3>
                <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-500">
                  {t("This feedback form opens on {{when}}.", {
                    when: formatFeedbackDate(form.opens_at),
                  })}
                </p>
                {form.closes_at && (
                  <p className="mt-1 text-xs text-ink-400">
                    {t("Closes on {{when}}.", { when: formatFeedbackDate(form.closes_at) })}
                  </p>
                )}
                {past_submission_count > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-6"
                    onClick={() => setTab("history")}
                  >
                    {t("View my submissions")}
                  </Button>
                )}
              </div>
            </div>
          ) : submission_status === "closed" ? (
            <div className="space-y-4">
              <div className="studio-card rounded-[var(--radius-card-lg)] border border-t-4 border-line border-t-brand-500 bg-white p-6">
                <h2 className="text-xl font-bold text-navy-900">{resolvedFormTitle}</h2>
                {resolvedFormDesc && (
                  <p className="mt-2 whitespace-pre-line text-sm text-ink-600">{resolvedFormDesc}</p>
                )}
                {(form.opens_at || form.closes_at) && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-500">
                    {form.opens_at && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-0.5">
                        <Clock size={13} className="shrink-0 text-ink-400" />
                        {t("Opens: {{when}}", { when: formatFeedbackDate(form.opens_at) })}
                      </span>
                    )}
                    {form.closes_at && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-0.5">
                        <Clock size={13} className="shrink-0 text-ink-400" />
                        {t("Closes: {{when}}", { when: formatFeedbackDate(form.closes_at) })}
                      </span>
                    )}
                  </div>
                )}
              </div>
              <div className="studio-card rounded-[var(--radius-card-lg)] border border-line bg-white p-8 text-center">
                <LockSimple size={36} className="mx-auto text-ink-400" />
                <h3 className="mt-3 text-lg font-semibold text-navy-900">
                  {t("Submissions are closed")}
                </h3>
                <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-500">
                  {t("This feedback form closed on {{when}}.", {
                    when: formatFeedbackDate(form.closes_at),
                  })}
                </p>
                {past_submission_count > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-6"
                    onClick={() => setTab("history")}
                  >
                    {t("View my submissions")}
                  </Button>
                )}
              </div>
            </div>
          ) : submission_status === "already_submitted" ? (
            <div className="studio-card rounded-[var(--radius-card-lg)] border border-line bg-white p-8 text-center">
              <CheckCircle size={40} weight="fill" className="mx-auto text-success" />
              <h2 className="mt-3 text-lg font-semibold text-navy-900">
                {justSubmitted
                  ? t("Thank you for your feedback!")
                  : t("You have already submitted your response")}
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-500">
                {t("This feedback form accepts one submission per account. You can review your previous response in read-only mode.")}
              </p>
              <Button
                type="button"
                className="mt-6"
                onClick={() => {
                  setHistoryRefreshSignal((c) => c + 1);
                  setTab("history");
                }}
              >
                {t("View my submissions")}
              </Button>
            </div>
          ) : (
            <FeedbackForm
              title={form.title}
              titleVi={form.title_vi}
              description={form.description}
              descriptionVi={form.description_vi}
              allowMultiple={form.allow_multiple_submissions}
              opensAt={form.opens_at}
              closesAt={form.closes_at}
              questions={questions}
              onSubmitted={async () => {
                setJustSubmitted(true);
                await refresh();
                setHistoryRefreshSignal((c) => c + 1);
              }}
              onViewHistory={() => {
                setJustSubmitted(false);
                setHistoryRefreshSignal((c) => c + 1);
                setTab("history");
              }}
            />
          )
        ) : (
          <SubmissionHistory refreshSignal={historyRefreshSignal} />
        )}
      </div>
    </div>
  );
}
