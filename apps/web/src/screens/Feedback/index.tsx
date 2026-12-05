import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AnimatePresence, MotionConfig, m } from "motion/react";
import {
  ArrowLeft,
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
import { FormDirectory } from "./FormDirectory";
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
    past_submission_count,
    forms,
    refresh,
  } = useFeedback();

  const lang = getLanguage() as FeedbackLanguage;
  const [searchParams, setSearchParams] = useSearchParams();
  const [historyRefreshSignal, setHistoryRefreshSignal] = useState(0);
  const [justSubmittedFormId, setJustSubmittedFormId] = useState<number | null>(null);

  const hasAnyForms = forms.length > 0;
  const tabParam = searchParams.get("tab") === "history" ? "history" : "submit";
  const effectiveTab: Tab = hasAnyForms ? tabParam : "history";

  const requestedFormParam = searchParams.get("form");
  const requestedFormId = requestedFormParam ? Number(requestedFormParam) : NaN;
  const selectedItem =
    forms.length === 1
      ? forms[0]
      : Number.isFinite(requestedFormId)
        ? forms.find((item) => item.form.id === requestedFormId) ?? null
        : null;

  function setTab(nextTab: Tab) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextTab === "history") {
        next.set("tab", "history");
      } else {
        next.delete("tab");
      }
      return next;
    });
  }

  function selectForm(formId: number) {
    setJustSubmittedFormId(null);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("tab");
      next.set("form", String(formId));
      return next;
    });
    if (typeof window !== "undefined" && window.scrollY > 80) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function clearSelectedForm() {
    setJustSubmittedFormId(null);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("form");
      return next;
    });
    if (typeof window !== "undefined" && window.scrollY > 80) {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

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

  if (!hasAnyForms && past_submission_count === 0) {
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

  const activeForm = selectedItem?.form ?? null;
  const activeQuestions = selectedItem?.questions ?? [];
  const activeStatus = selectedItem?.submission_status ?? "hidden";
  const resolvedFormTitle = activeForm
    ? pickBilingual(activeForm.title, activeForm.title_vi, lang)
    : "";
  const resolvedFormDesc = activeForm
    ? pickBilingual(activeForm.description, activeForm.description_vi, lang)
    : "";
  const justSubmitted = Boolean(activeForm && justSubmittedFormId === activeForm.id);

  return (
    <MotionConfig reducedMotion="user">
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
        {hasAnyForms && (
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

      {!hasAnyForms && past_submission_count > 0 && (
        <div className="mt-5 rounded-[var(--radius-card)] border border-line bg-white px-4 py-3 text-sm text-ink-600">
          {t("No new feedback questions currently apply to your account, so you are viewing your previous submissions in read-only mode.")}
        </div>
      )}

      <div className="mt-6">
        <AnimatePresence mode="wait" initial={false}>
        {effectiveTab === "submit" ? (
          selectedItem && activeForm ? (
            <m.div
              key={`form-${activeForm.id}`}
              initial={{ opacity: 0, x: 20, y: 6 }}
              animate={{
                opacity: 1,
                x: 0,
                y: 0,
                transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
              }}
              exit={{
                opacity: 0,
                x: 16,
                transition: { duration: 0.18, ease: [0.4, 0, 0.2, 1] },
              }}
              className="space-y-4"
            >
              {forms.length >= 2 && (
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={clearSelectedForm}
                  >
                    <ArrowLeft size={14} />
                    {t("Back to feedback forms")}
                  </Button>
                </div>
              )}

              {activeStatus === "not_open_yet" ? (
                <div className="space-y-4">
                  <div className="studio-card rounded-[var(--radius-card-lg)] border border-t-4 border-line border-t-brand-500 bg-white p-6">
                    <h2 className="text-xl font-bold text-navy-900">{resolvedFormTitle}</h2>
                    {resolvedFormDesc && (
                      <p className="mt-2 whitespace-pre-line text-sm text-ink-600">
                        {resolvedFormDesc}
                      </p>
                    )}
                    {(activeForm.opens_at || activeForm.closes_at) && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-500">
                        {activeForm.opens_at && (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-0.5">
                            <Clock size={13} className="shrink-0 text-ink-400" />
                            {t("Opens: {{when}}", {
                              when: formatFeedbackDate(activeForm.opens_at),
                            })}
                          </span>
                        )}
                        {activeForm.closes_at && (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-0.5">
                            <Clock size={13} className="shrink-0 text-ink-400" />
                            {t("Closes: {{when}}", {
                              when: formatFeedbackDate(activeForm.closes_at),
                            })}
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
                        when: formatFeedbackDate(activeForm.opens_at),
                      })}
                    </p>
                    {activeForm.closes_at && (
                      <p className="mt-1 text-xs text-ink-400">
                        {t("Closes on {{when}}.", {
                          when: formatFeedbackDate(activeForm.closes_at),
                        })}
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
              ) : activeStatus === "closed" ? (
                <div className="space-y-4">
                  <div className="studio-card rounded-[var(--radius-card-lg)] border border-t-4 border-line border-t-brand-500 bg-white p-6">
                    <h2 className="text-xl font-bold text-navy-900">{resolvedFormTitle}</h2>
                    {resolvedFormDesc && (
                      <p className="mt-2 whitespace-pre-line text-sm text-ink-600">
                        {resolvedFormDesc}
                      </p>
                    )}
                    {(activeForm.opens_at || activeForm.closes_at) && (
                      <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-500">
                        {activeForm.opens_at && (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-0.5">
                            <Clock size={13} className="shrink-0 text-ink-400" />
                            {t("Opens: {{when}}", {
                              when: formatFeedbackDate(activeForm.opens_at),
                            })}
                          </span>
                        )}
                        {activeForm.closes_at && (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-0.5">
                            <Clock size={13} className="shrink-0 text-ink-400" />
                            {t("Closes: {{when}}", {
                              when: formatFeedbackDate(activeForm.closes_at),
                            })}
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
                        when: formatFeedbackDate(activeForm.closes_at),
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
              ) : activeStatus === "already_submitted" ? (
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
                  key={activeForm.id}
                  formId={activeForm.id}
                  title={activeForm.title}
                  titleVi={activeForm.title_vi}
                  description={activeForm.description}
                  descriptionVi={activeForm.description_vi}
                  allowMultiple={activeForm.allow_multiple_submissions}
                  opensAt={activeForm.opens_at}
                  closesAt={activeForm.closes_at}
                  questions={activeQuestions}
                  onSubmitted={async () => {
                    setJustSubmittedFormId(activeForm.id);
                    await refresh();
                    setHistoryRefreshSignal((c) => c + 1);
                  }}
                  onViewHistory={() => {
                    setJustSubmittedFormId(null);
                    setHistoryRefreshSignal((c) => c + 1);
                    setTab("history");
                  }}
                />
              )}
            </m.div>
          ) : (
            <m.div
              key="directory"
              initial={{ opacity: 0, x: -16 }}
              animate={{
                opacity: 1,
                x: 0,
                transition: { duration: 0.26, ease: [0.22, 1, 0.36, 1] },
              }}
              exit={{
                opacity: 0,
                x: -14,
                transition: { duration: 0.16, ease: [0.4, 0, 0.2, 1] },
              }}
            >
              <FormDirectory forms={forms} onSelectForm={selectForm} />
            </m.div>
          )
        ) : (
          <m.div
            key="history"
            initial={{ opacity: 0, y: 10 }}
            animate={{
              opacity: 1,
              y: 0,
              transition: { duration: 0.24, ease: [0.22, 1, 0.36, 1] },
            }}
            exit={{
              opacity: 0,
              y: -8,
              transition: { duration: 0.16, ease: [0.4, 0, 0.2, 1] },
            }}
          >
            <SubmissionHistory refreshSignal={historyRefreshSignal} />
          </m.div>
        )}
        </AnimatePresence>
      </div>
    </div>
    </MotionConfig>
  );
}
