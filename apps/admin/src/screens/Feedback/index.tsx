import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Eye, FloppyDisk } from "@phosphor-icons/react";
import {
  cn,
  computeFeedbackWindowStatus,
  validateAdminFeedbackForm,
  type AdminFeedbackFormPayload,
  type AdminFeedbackQuestion,
  type FeedbackFormValidationError,
} from "@etymos/shared";
import { Switch } from "../../components/Switch";
import { ListItemsSkeleton } from "../../components/Skeleton";
import { StatusBadge } from "../../components/StatusBadge";
import {
  friendlyFeedbackAdminError,
  loadAdminFeedbackForm,
  saveAdminFeedbackForm,
  setAdminFeedbackVisibility,
} from "../../lib/feedbackQueries";
import { t, tr } from "../../lib/i18n";
import { pushToast } from "../../lib/toast";
import { PreviewModal } from "./PreviewModal";
import { QuestionsBuilder } from "./QuestionsBuilder";
import { ResponsesView } from "./ResponsesView";

type Tab = "questions" | "responses";

interface DraftState {
  title: string;
  title_vi: string;
  description: string;
  description_vi: string;
  is_visible: boolean;
  opens_at: string | null;
  closes_at: string | null;
  allow_multiple_submissions: boolean;
  questions: AdminFeedbackQuestion[];
}

function toDraft(payload: AdminFeedbackFormPayload): DraftState {
  return {
    title: payload.form.title,
    title_vi: payload.form.title_vi,
    description: payload.form.description,
    description_vi: payload.form.description_vi,
    is_visible: payload.form.is_visible,
    opens_at: payload.form.opens_at ?? null,
    closes_at: payload.form.closes_at ?? null,
    allow_multiple_submissions: payload.form.allow_multiple_submissions ?? true,
    questions: payload.questions,
  };
}

export default function FeedbackAdminPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: Tab = searchParams.get("tab") === "responses" ? "responses" : "questions";

  const [savedSnapshot, setSavedSnapshot] = useState<string>("");
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [totalSubmissions, setTotalSubmissions] = useState(0);
  const [questionResponseCounts, setQuestionResponseCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [validationErrors, setValidationErrors] = useState<FeedbackFormValidationError[]>([]);

  const applyLoaded = useCallback((payload: AdminFeedbackFormPayload) => {
    const nextDraft = toDraft(payload);
    setDraft(nextDraft);
    setSavedSnapshot(JSON.stringify(nextDraft));
    setTotalSubmissions(payload.total_submissions ?? 0);
    setQuestionResponseCounts(payload.question_response_counts ?? {});
    setValidationErrors([]);
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadAdminFeedbackForm()
      .then((payload) => {
        if (!cancelled) applyLoaded(payload);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(friendlyFeedbackAdminError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [applyLoaded]);

  const isDirty = useMemo(() => {
    if (!draft) return false;
    return JSON.stringify(draft) !== savedSnapshot;
  }, [draft, savedSnapshot]);

  const windowStatus = useMemo(
    () => (draft ? computeFeedbackWindowStatus(draft.opens_at, draft.closes_at) : "open"),
    [draft],
  );

  function setTab(next: Tab) {
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (next === "questions") p.delete("tab");
        else p.set("tab", next);
        return p;
      },
      { replace: true },
    );
  }

  async function handleSave(overrideVisible?: boolean): Promise<boolean> {
    if (!draft) return false;
    const candidate: DraftState = {
      ...draft,
      is_visible: overrideVisible ?? draft.is_visible,
    };
    const errs = validateAdminFeedbackForm(candidate, candidate.questions);
    setValidationErrors(errs);
    if (errs.length > 0) {
      pushToast({ kind: "error", title: t("Please fix the highlighted form errors.") });
      return false;
    }

    setSaving(true);
    setError(null);
    try {
      const updated = await saveAdminFeedbackForm(candidate);
      applyLoaded(updated);
      pushToast({ kind: "success", title: t("Feedback form saved") });
      return true;
    } catch (err) {
      const msg = friendlyFeedbackAdminError(err);
      setError(msg);
      pushToast({ kind: "error", title: msg });
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleVisibility(nextVisible: boolean) {
    if (!draft) return;

    // Dirty-draft contract (rpc-contracts.md §1.4): save atomically if dirty,
    // otherwise flip visibility directly via admin_set_feedback_visibility.
    if (isDirty) {
      await handleSave(nextVisible);
      return;
    }

    const errs = validateAdminFeedbackForm({ ...draft, is_visible: nextVisible }, draft.questions);
    setValidationErrors(errs);
    if (errs.length > 0) {
      pushToast({
        kind: "error",
        title: t("Add at least one valid question and a form title before showing Feedback on the user site."),
      });
      return;
    }

    setToggling(true);
    setError(null);
    try {
      const updatedForm = await setAdminFeedbackVisibility(nextVisible);
      const nextDraft = { ...draft, is_visible: updatedForm.is_visible };
      setDraft(nextDraft);
      setSavedSnapshot(JSON.stringify(nextDraft));
      pushToast({
        kind: "success",
        title: updatedForm.is_visible
          ? t("Feedback section is now visible to users")
          : t("Feedback section is now hidden from users"),
      });
    } catch (err) {
      const msg = friendlyFeedbackAdminError(err);
      setError(msg);
      pushToast({ kind: "error", title: msg });
    } finally {
      setToggling(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-h1 font-semibold tracking-tight text-fg">{t("Feedback")}</h1>
            {draft && (
              <StatusBadge
                label={draft.is_visible ? tr("Visible on user site") : tr("Hidden from user site")}
                tone={draft.is_visible ? "success" : "neutral"}
                capitalize={false}
              />
            )}
            {draft && windowStatus === "not_open_yet" && (
              <StatusBadge label={tr("Scheduled")} tone="info" capitalize={false} />
            )}
            {draft && windowStatus === "closed" && (
              <StatusBadge label={tr("Closed")} tone="warning" capitalize={false} />
            )}
            {draft && !draft.allow_multiple_submissions && (
              <StatusBadge label={tr("1 response / user")} tone="neutral" capitalize={false} />
            )}
            {isDirty && (
              <StatusBadge label={tr("Unsaved changes")} tone="warning" capitalize={false} />
            )}
          </div>
          <p className="mt-1 text-caption text-fg-muted">
            {t("Build a Google-Forms-style questionnaire, target specific customer segments per question, and review responses.")}
          </p>
        </div>

        {draft && (
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 rounded-control border border-border bg-surface px-3 py-1.5 shadow-card">
              <span className="text-caption font-medium text-fg-muted">
                {t("Show on user site")}
              </span>
              <Switch
                checked={draft.is_visible}
                disabled={saving || toggling}
                onChange={handleToggleVisibility}
              />
            </div>

            {tab === "questions" && (
              <>
                <button
                  type="button"
                  onClick={() => setPreviewOpen(true)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border border-border bg-surface px-3.5 py-2 text-caption font-semibold text-fg transition hover:bg-surface-raised"
                >
                  <Eye size={16} weight="bold" />
                  {t("Preview")}
                </button>
                <button
                  type="button"
                  disabled={saving || toggling}
                  onClick={() => handleSave()}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-control bg-accent px-4 py-2 text-caption font-semibold text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <FloppyDisk size={16} weight="bold" />
                  {saving ? t("Saving…") : t("Save form")}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center gap-1 border-b border-border">
        {(
          [
            ["questions", tr("Questions")],
            ["responses", tr("Responses")],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={cn(
              "cursor-pointer border-b-2 px-4 py-2.5 text-body font-medium transition-colors",
              tab === key
                ? "border-accent text-accent"
                : "border-transparent text-fg-muted hover:text-fg",
            )}
          >
            {t(label)}
            {key === "responses" && totalSubmissions > 0 && (
              <span className="ml-2 rounded-full bg-surface-raised px-2 py-0.5 font-mono text-micro text-fg">
                {totalSubmissions}
              </span>
            )}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-control border border-destructive/40 bg-destructive-bg px-4 py-3 text-caption text-destructive">
          {error}
        </div>
      )}

      {loading || !draft ? (
        <ListItemsSkeleton count={4} />
      ) : tab === "questions" ? (
        <QuestionsBuilder
          title={draft.title}
          titleVi={draft.title_vi}
          description={draft.description}
          descriptionVi={draft.description_vi}
          opensAt={draft.opens_at}
          closesAt={draft.closes_at}
          allowMultipleSubmissions={draft.allow_multiple_submissions}
          questions={draft.questions}
          questionResponseCounts={questionResponseCounts}
          errors={validationErrors}
          onFormChange={(patch) => setDraft((prev) => (prev ? { ...prev, ...patch } : prev))}
          onQuestionsChange={(questions) =>
            setDraft((prev) => (prev ? { ...prev, questions } : prev))
          }
        />
      ) : (
        <ResponsesView />
      )}

      {draft && (
        <PreviewModal
          open={previewOpen}
          onClose={() => setPreviewOpen(false)}
          title={draft.title}
          titleVi={draft.title_vi}
          description={draft.description}
          descriptionVi={draft.description_vi}
          opensAt={draft.opens_at}
          closesAt={draft.closes_at}
          allowMultipleSubmissions={draft.allow_multiple_submissions}
          questions={draft.questions}
        />
      )}
    </div>
  );
}
