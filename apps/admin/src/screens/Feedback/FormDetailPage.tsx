import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Archive,
  ArrowCounterClockwise,
  ArrowLeft,
  DownloadSimple,
  Eye,
  FloppyDisk,
  UploadSimple,
} from "@phosphor-icons/react";
import {
  cn,
  computeFeedbackWindowStatus,
  pickBilingual,
  validateAdminFeedbackForm,
  type AdminFeedbackFormPayload,
  type AdminFeedbackQuestion,
  type FeedbackAudienceMode,
  type FeedbackFormValidationError,
  type FeedbackLanguage,
  type FeedbackPlanTarget,
  type FeedbackSegmentTarget,
  type FeedbackXlsxImportMode,
} from "@etymos/shared";
import { ListItemsSkeleton } from "../../components/Skeleton";
import { StatusBadge } from "../../components/StatusBadge";
import { Switch } from "../../components/Switch";
import {
  archiveAdminFeedbackForm,
  createAdminFeedbackForm,
  friendlyFeedbackAdminError,
  loadAdminFeedbackForm,
  saveAdminFeedbackForm,
  setAdminFeedbackVisibility,
  type AdminFeedbackFormDraftInput,
} from "../../lib/feedbackQueries";
import { exportFeedbackFormToXlsx } from "../../lib/feedbackXlsxIO";
import { getLanguage, t, tr } from "../../lib/i18n";
import { pushToast } from "../../lib/toast";
import { PreviewModal } from "./PreviewModal";
import { QuestionsBuilder } from "./QuestionsBuilder";
import { ResponsesView } from "./ResponsesView";
import { XlsxImportModal, type XlsxImportConfirmPayload } from "./XlsxImportModal";

type Tab = "questions" | "responses";

export interface FeedbackEditorDraftState {
  title: string;
  title_vi: string;
  description: string;
  description_vi: string;
  is_visible: boolean;
  is_archived: boolean;
  opens_at: string | null;
  closes_at: string | null;
  allow_multiple_submissions: boolean;
  audience_mode: FeedbackAudienceMode;
  audience_plans: FeedbackPlanTarget[];
  audience_segments: FeedbackSegmentTarget[];
  audience_emails: string[];
  questions: AdminFeedbackQuestion[];
}

function makeEmptyDraft(): FeedbackEditorDraftState {
  return {
    title: "",
    title_vi: "",
    description: "",
    description_vi: "",
    is_visible: false,
    is_archived: false,
    opens_at: null,
    closes_at: null,
    allow_multiple_submissions: true,
    audience_mode: "all",
    audience_plans: [],
    audience_segments: [],
    audience_emails: [],
    questions: [],
  };
}

function toDraft(payload: AdminFeedbackFormPayload): FeedbackEditorDraftState {
  return {
    title: payload.form.title,
    title_vi: payload.form.title_vi,
    description: payload.form.description,
    description_vi: payload.form.description_vi,
    is_visible: payload.form.is_visible,
    is_archived: payload.form.is_archived ?? false,
    opens_at: payload.form.opens_at ?? null,
    closes_at: payload.form.closes_at ?? null,
    allow_multiple_submissions: payload.form.allow_multiple_submissions ?? true,
    audience_mode: payload.form.audience_mode ?? "all",
    audience_plans: payload.form.audience_plans ?? [],
    audience_segments: payload.form.audience_segments ?? [],
    audience_emails: payload.form.audience_emails ?? [],
    questions: payload.questions,
  };
}

export default function FormDetailPage() {
  const { formId: rawFormId } = useParams<{ formId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const lang = getLanguage() as FeedbackLanguage;

  const isNewMode = !rawFormId || rawFormId === "new";
  const parsedId = isNewMode ? null : Number.parseInt(rawFormId, 10);
  const validNumericId = parsedId !== null && Number.isInteger(parsedId) && parsedId > 0 ? parsedId : null;

  const tab: Tab =
    !isNewMode && searchParams.get("tab") === "responses" ? "responses" : "questions";

  const [savedSnapshot, setSavedSnapshot] = useState<string>(() =>
    isNewMode ? JSON.stringify(makeEmptyDraft()) : "",
  );
  const [draft, setDraft] = useState<FeedbackEditorDraftState | null>(() =>
    isNewMode ? makeEmptyDraft() : null,
  );
  const [totalSubmissions, setTotalSubmissions] = useState(0);
  const [questionResponseCounts, setQuestionResponseCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(!isNewMode);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [xlsxModalOpen, setXlsxModalOpen] = useState(false);
  const [exportingXlsx, setExportingXlsx] = useState(false);
  const [pendingImportMode, setPendingImportMode] = useState<FeedbackXlsxImportMode | null>(null);
  const [error, setError] = useState<string | null>(() =>
    !isNewMode && validNumericId === null ? t("Feedback form not found.") : null,
  );
  const [validationErrors, setValidationErrors] = useState<FeedbackFormValidationError[]>([]);

  const applyLoaded = useCallback((payload: AdminFeedbackFormPayload) => {
    const nextDraft = toDraft(payload);
    setDraft(nextDraft);
    setSavedSnapshot(JSON.stringify(nextDraft));
    setTotalSubmissions(payload.total_submissions ?? 0);
    setQuestionResponseCounts(payload.question_response_counts ?? {});
    setValidationErrors([]);
    setPendingImportMode(null);
  }, []);

  useEffect(() => {
    if (isNewMode) {
      const fresh = makeEmptyDraft();
      setDraft(fresh);
      setSavedSnapshot(JSON.stringify(fresh));
      setTotalSubmissions(0);
      setQuestionResponseCounts({});
      setError(null);
      setValidationErrors([]);
      setPendingImportMode(null);
      setLoading(false);
      return;
    }
    if (validNumericId === null) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    loadAdminFeedbackForm(validNumericId)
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
  }, [isNewMode, validNumericId, applyLoaded]);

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
    const candidate: FeedbackEditorDraftState = {
      ...draft,
      is_visible: overrideVisible ?? draft.is_visible,
    };
    const errs = validateAdminFeedbackForm(candidate, candidate.questions);
    setValidationErrors(errs);
    if (errs.length > 0) {
      pushToast({ kind: "error", title: t("Please fix the highlighted form errors.") });
      return false;
    }

    const input: AdminFeedbackFormDraftInput = {
      title: candidate.title,
      title_vi: candidate.title_vi,
      description: candidate.description,
      description_vi: candidate.description_vi,
      is_visible: candidate.is_visible,
      opens_at: candidate.opens_at,
      closes_at: candidate.closes_at,
      allow_multiple_submissions: candidate.allow_multiple_submissions,
      audience_mode: candidate.audience_mode,
      audience_plans: candidate.audience_plans,
      audience_segments: candidate.audience_segments,
      audience_emails: candidate.audience_emails,
      questions: candidate.questions,
      source: isNewMode && pendingImportMode ? "xlsx_import" : "manual",
      importMode: pendingImportMode,
    };

    setSaving(true);
    setError(null);
    try {
      if (isNewMode) {
        const created = await createAdminFeedbackForm(input);
        applyLoaded(created);
        pushToast({ kind: "success", title: t("Feedback form created") });
        navigate(`/feedback/${created.form.id}`, { replace: true });
      } else if (validNumericId !== null) {
        const updated = await saveAdminFeedbackForm(validNumericId, input);
        applyLoaded(updated);
        pushToast({ kind: "success", title: t("Feedback form saved") });
      }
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
    if (draft.is_archived && nextVisible) {
      pushToast({
        kind: "error",
        title: t("Restore this archived form before making it visible on the user site."),
      });
      return;
    }

    if (isNewMode || isDirty) {
      await handleSave(nextVisible);
      return;
    }
    if (validNumericId === null) return;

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
      const updatedForm = await setAdminFeedbackVisibility(validNumericId, nextVisible);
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

  async function handleToggleArchive() {
    if (!draft || isNewMode || validNumericId === null) return;
    const nextArchived = !draft.is_archived;
    setToggling(true);
    try {
      const updated = await archiveAdminFeedbackForm(validNumericId, nextArchived);
      const nextDraft: FeedbackEditorDraftState = {
        ...draft,
        is_archived: updated.is_archived,
        is_visible: updated.is_visible,
      };
      setDraft(nextDraft);
      setSavedSnapshot(JSON.stringify(nextDraft));
      pushToast({
        kind: "success",
        title: nextArchived ? t("Feedback form archived") : t("Feedback form restored as hidden draft"),
      });
    } catch (err) {
      pushToast({ kind: "error", title: friendlyFeedbackAdminError(err) });
    } finally {
      setToggling(false);
    }
  }

  function handleXlsxApply({ parsed, importMode, applyFormSettings }: XlsxImportConfirmPayload) {
    setDraft((prev) => {
      if (!prev) return prev;
      const mergedQuestions = (
        importMode === "append" ? [...prev.questions, ...parsed.questions] : parsed.questions
      ).map((q, index) => ({ ...q, sort_order: index }));

      const next: FeedbackEditorDraftState = {
        ...prev,
        questions: mergedQuestions,
      };

      if (applyFormSettings && parsed.hasFormSettings) {
        const s = parsed.formSettings;
        if (s.title !== undefined) next.title = s.title;
        if (s.title_vi !== undefined) next.title_vi = s.title_vi;
        if (s.description !== undefined) next.description = s.description;
        if (s.description_vi !== undefined) next.description_vi = s.description_vi;
        if (s.opens_at !== undefined) next.opens_at = s.opens_at;
        if (s.closes_at !== undefined) next.closes_at = s.closes_at;
        if (s.allow_multiple_submissions !== undefined) {
          next.allow_multiple_submissions = s.allow_multiple_submissions;
        }
        if (s.audience_mode !== undefined) next.audience_mode = s.audience_mode;
        if (s.audience_plans !== undefined) next.audience_plans = s.audience_plans;
        if (s.audience_segments !== undefined) next.audience_segments = s.audience_segments;
        if (s.audience_emails !== undefined) next.audience_emails = s.audience_emails;
      }

      return next;
    });
    setPendingImportMode(importMode);
    setValidationErrors([]);
    setXlsxModalOpen(false);
    pushToast({
      kind: "success",
      title: t("Spreadsheet applied to draft. Review questions and click Save form to persist."),
    });
  }

  async function handleExportXlsx() {
    if (!draft || exportingXlsx) return;
    setExportingXlsx(true);
    try {
      await exportFeedbackFormToXlsx(draft, draft.questions);
      pushToast({ kind: "success", title: t("Feedback form exported to .xlsx") });
    } catch {
      pushToast({ kind: "error", title: t("Could not export feedback form to .xlsx.") });
    } finally {
      setExportingXlsx(false);
    }
  }

  const headerTitle = isNewMode
    ? t("New feedback form")
    : draft
      ? pickBilingual(draft.title, draft.title_vi, lang) || t("Untitled form")
      : t("Feedback");

  return (
    <div className="space-y-5">
      <div>
        <Link
          to="/feedback"
          className="inline-flex items-center gap-1.5 text-caption font-medium text-fg-muted transition hover:text-accent"
        >
          <ArrowLeft size={14} weight="bold" />
          {t("All feedback forms")}
        </Link>
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-h1 font-semibold tracking-tight text-fg">{headerTitle}</h1>
            {draft && draft.is_archived ? (
              <StatusBadge label={tr("Archived")} tone="neutral" capitalize={false} />
            ) : (
              draft && (
                <StatusBadge
                  label={draft.is_visible ? tr("Visible on user site") : tr("Hidden from user site")}
                  tone={draft.is_visible ? "success" : "neutral"}
                  capitalize={false}
                />
              )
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
            {draft && draft.audience_mode === "targeted" && (
              <StatusBadge label={tr("Targeted audience")} tone="info" capitalize={false} />
            )}
            {isDirty && (
              <StatusBadge label={tr("Unsaved changes")} tone="warning" capitalize={false} />
            )}
          </div>
          <p className="mt-1 text-caption text-fg-muted">
            {t("Configure bilingual prompts, schedule windows, response limits, and audience rules for this form.")}
          </p>
        </div>

        {draft && (
          <div className="flex flex-wrap items-center gap-3">
            {!draft.is_archived && (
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
            )}

            {!isNewMode && (
              <button
                type="button"
                disabled={saving || toggling}
                onClick={handleToggleArchive}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border border-border bg-surface px-3 py-2 text-caption font-semibold text-fg transition hover:bg-surface-raised disabled:opacity-60"
              >
                {draft.is_archived ? (
                  <>
                    <ArrowCounterClockwise size={15} weight="bold" />
                    {t("Restore")}
                  </>
                ) : (
                  <>
                    <Archive size={15} weight="bold" />
                    {t("Archive")}
                  </>
                )}
              </button>
            )}

            {tab === "questions" && (
              <>
                <button
                  type="button"
                  disabled={saving || toggling}
                  onClick={() => setXlsxModalOpen(true)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border border-border bg-surface px-3 py-2 text-caption font-semibold text-fg transition hover:bg-surface-raised disabled:opacity-60"
                >
                  <UploadSimple size={15} weight="bold" />
                  {t("Import .xlsx")}
                </button>
                <button
                  type="button"
                  disabled={saving || toggling || exportingXlsx}
                  onClick={handleExportXlsx}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border border-border bg-surface px-3 py-2 text-caption font-semibold text-fg transition hover:bg-surface-raised disabled:opacity-60"
                >
                  <DownloadSimple size={15} weight="bold" />
                  {t("Export .xlsx")}
                </button>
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

      {draft?.is_archived && (
        <div className="rounded-control border border-border bg-surface-raised px-4 py-3 text-caption text-fg-muted">
          {t("This form is archived and hidden from new submissions. Existing responses remain accessible.")}
        </div>
      )}

      <div className="flex items-center gap-1 border-b border-border">
        {(
          isNewMode
            ? ([["questions", tr("Questions")]] as const)
            : ([
                ["questions", tr("Questions")],
                ["responses", tr("Responses")],
              ] as const)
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
          audienceMode={draft.audience_mode}
          audiencePlans={draft.audience_plans}
          audienceSegments={draft.audience_segments}
          audienceEmails={draft.audience_emails}
          questions={draft.questions}
          questionResponseCounts={questionResponseCounts}
          errors={validationErrors}
          onFormChange={(patch) => setDraft((prev) => (prev ? { ...prev, ...patch } : prev))}
          onQuestionsChange={(questions) =>
            setDraft((prev) => (prev ? { ...prev, questions } : prev))
          }
        />
      ) : validNumericId !== null ? (
        <ResponsesView formId={validNumericId} />
      ) : null}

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
          formAudience={{
            audience_mode: draft.audience_mode,
            audience_plans: draft.audience_plans,
            audience_segments: draft.audience_segments,
            audience_emails: draft.audience_emails,
          }}
          questions={draft.questions}
        />
      )}

      {draft && (
        <XlsxImportModal
          open={xlsxModalOpen}
          mode="existing"
          existingQuestionCount={draft.questions.length}
          onClose={() => setXlsxModalOpen(false)}
          onConfirm={handleXlsxApply}
        />
      )}
    </div>
  );
}
