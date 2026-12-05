import { Clock, Plus, UsersThree } from "@phosphor-icons/react";
import {
  FEEDBACK_MAX_QUESTIONS,
  FEEDBACK_QUESTION_TYPES,
  FORM_DESC_MAX_LENGTH,
  FORM_TITLE_MAX_LENGTH,
  cn,
  defaultConfigForQuestionType,
  type AdminFeedbackQuestion,
  type FeedbackAudienceMode,
  type FeedbackFormValidationError,
  type FeedbackPlanTarget,
  type FeedbackQuestionType,
  type FeedbackSegmentTarget,
} from "@etymos/shared";
import { t } from "../../lib/i18n";
import { AudienceEditor } from "./AudienceEditor";
import { QUESTION_TYPE_LABELS, QuestionCard, validationErrorMessage } from "./QuestionCard";

const INPUT =
  "w-full rounded-control border border-border bg-surface-muted px-3 py-2 text-body text-fg outline-none focus-visible:border-accent";

function isoToLocalDatetimeInput(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function localDatetimeInputToIso(value: string): string | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

interface QuestionsBuilderProps {
  title: string;
  titleVi: string;
  description: string;
  descriptionVi: string;
  opensAt: string | null;
  closesAt: string | null;
  allowMultipleSubmissions: boolean;
  audienceMode: FeedbackAudienceMode;
  audiencePlans: FeedbackPlanTarget[];
  audienceSegments: FeedbackSegmentTarget[];
  audienceEmails: string[];
  questions: AdminFeedbackQuestion[];
  questionResponseCounts: Record<string, number>;
  errors: FeedbackFormValidationError[];
  onFormChange: (patch: {
    title?: string;
    title_vi?: string;
    description?: string;
    description_vi?: string;
    opens_at?: string | null;
    closes_at?: string | null;
    allow_multiple_submissions?: boolean;
    audience_mode?: FeedbackAudienceMode;
    audience_plans?: FeedbackPlanTarget[];
    audience_segments?: FeedbackSegmentTarget[];
    audience_emails?: string[];
  }) => void;
  onQuestionsChange: (next: AdminFeedbackQuestion[]) => void;
}

function makeNewQuestion(type: FeedbackQuestionType, sortOrder: number): AdminFeedbackQuestion {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `00000000-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, "0")}`;
  return {
    id,
    question_type: type,
    prompt: "",
    prompt_vi: "",
    description: "",
    description_vi: "",
    required: false,
    sort_order: sortOrder,
    config: defaultConfigForQuestionType(type),
    audience_mode: "all",
    audience_plans: [],
    audience_segments: [],
    audience_emails: [],
  };
}

export function QuestionsBuilder({
  title,
  titleVi,
  description,
  descriptionVi,
  opensAt,
  closesAt,
  allowMultipleSubmissions,
  audienceMode,
  audiencePlans,
  audienceSegments,
  audienceEmails,
  questions,
  questionResponseCounts,
  errors,
  onFormChange,
  onQuestionsChange,
}: QuestionsBuilderProps) {
  const formErrors = errors.filter((e) => e.scope === "form");
  const hasScheduleError = formErrors.some((e) => e.code === "schedule_window_invalid");
  const hasFormAudienceError = formErrors.some((e) => e.code === "form_audience_empty_target");

  function addQuestion(type: FeedbackQuestionType = "multiple_choice") {
    onQuestionsChange([...questions, makeNewQuestion(type, questions.length)]);
  }

  function updateQuestion(idx: number, next: AdminFeedbackQuestion) {
    onQuestionsChange(questions.map((q, i) => (i === idx ? next : q)));
  }

  function moveQuestion(from: number, to: number) {
    if (to < 0 || to >= questions.length) return;
    const next = [...questions];
    const [moved] = next.splice(from, 1);
    if (moved) next.splice(to, 0, moved);
    onQuestionsChange(next.map((q, idx) => ({ ...q, sort_order: idx })));
  }

  function duplicateQuestion(idx: number) {
    const src = questions[idx];
    if (!src) return;
    const copy = makeNewQuestion(src.question_type, idx + 1);
    const cloned: AdminFeedbackQuestion = {
      ...src,
      id: copy.id,
      config: structuredClone(src.config),
      audience_plans: [...src.audience_plans],
      audience_segments: [...src.audience_segments],
      audience_emails: [...src.audience_emails],
    };
    const next = [...questions];
    next.splice(idx + 1, 0, cloned);
    onQuestionsChange(next.map((q, i) => ({ ...q, sort_order: i })));
  }

  function deleteQuestion(idx: number) {
    onQuestionsChange(
      questions.filter((_, i) => i !== idx).map((q, i) => ({ ...q, sort_order: i })),
    );
  }

  return (
    <div className="space-y-4">
      <section className="rounded-card border border-t-4 border-border border-t-accent bg-surface p-5 shadow-card">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-h2 font-semibold text-fg">{t("Form header")}</h2>
          <p className="text-caption text-fg-subtle">
            {t("Fill English, Vietnamese, or both — blank fields fall back to the other language automatically.")}
          </p>
        </div>

        {formErrors.length > 0 && (
          <ul className="mb-4 space-y-1 rounded-control bg-destructive-bg px-3 py-2 text-caption text-destructive">
            {formErrors.map((err, i) => (
              <li key={`${err.code}-${i}`}>{validationErrorMessage(err.code)}</li>
            ))}
          </ul>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-caption font-medium text-fg-muted">
              {t("Form title (English)")}
            </label>
            <input
              type="text"
              maxLength={FORM_TITLE_MAX_LENGTH}
              value={title}
              onChange={(e) => onFormChange({ title: e.target.value })}
              placeholder={t("Share your feedback")}
              className={INPUT}
            />
          </div>
          <div>
            <label className="mb-1 block text-caption font-medium text-fg-muted">
              {t("Form title (Vietnamese)")}
            </label>
            <input
              type="text"
              maxLength={FORM_TITLE_MAX_LENGTH}
              value={titleVi}
              onChange={(e) => onFormChange({ title_vi: e.target.value })}
              placeholder={t("Gửi góp ý cho Etymos")}
              className={INPUT}
            />
          </div>
          <div>
            <label className="mb-1 block text-caption font-medium text-fg-muted">
              {t("Description (English, optional)")}
            </label>
            <textarea
              rows={2}
              maxLength={FORM_DESC_MAX_LENGTH}
              value={description}
              onChange={(e) => onFormChange({ description: e.target.value })}
              placeholder={t("Introductory note shown above the questions")}
              className={INPUT}
            />
          </div>
          <div>
            <label className="mb-1 block text-caption font-medium text-fg-muted">
              {t("Description (Vietnamese, optional)")}
            </label>
            <textarea
              rows={2}
              maxLength={FORM_DESC_MAX_LENGTH}
              value={descriptionVi}
              onChange={(e) => onFormChange({ description_vi: e.target.value })}
              placeholder={t("Lời giới thiệu hiển thị phía trên các câu hỏi")}
              className={INPUT}
            />
          </div>
        </div>
      </section>

      <section className="rounded-card border border-border bg-surface p-5 shadow-card">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock size={17} weight="bold" className="text-accent" />
            <h2 className="text-h2 font-semibold text-fg">{t("Submission schedule & limits")}</h2>
          </div>
          <p className="text-caption text-fg-subtle">
            {t("Schedule settings control when users can submit without hiding the Feedback section.")}
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="text-caption font-medium text-fg-muted">
                {t("Open time (optional)")}
              </label>
              {opensAt && (
                <button
                  type="button"
                  onClick={() => onFormChange({ opens_at: null })}
                  className="cursor-pointer text-micro font-medium text-accent hover:underline"
                >
                  {t("Clear time")}
                </button>
              )}
            </div>
            <input
              type="datetime-local"
              value={isoToLocalDatetimeInput(opensAt)}
              onChange={(e) => onFormChange({ opens_at: localDatetimeInputToIso(e.target.value) })}
              className={INPUT}
            />
            <p className="mt-1 text-micro text-fg-subtle">
              {t("Leave blank to accept responses immediately.")}
            </p>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between gap-2">
              <label className="text-caption font-medium text-fg-muted">
                {t("Close time (optional)")}
              </label>
              {closesAt && (
                <button
                  type="button"
                  onClick={() => onFormChange({ closes_at: null })}
                  className="cursor-pointer text-micro font-medium text-accent hover:underline"
                >
                  {t("Clear time")}
                </button>
              )}
            </div>
            <input
              type="datetime-local"
              value={isoToLocalDatetimeInput(closesAt)}
              onChange={(e) => onFormChange({ closes_at: localDatetimeInputToIso(e.target.value) })}
              className={cn(INPUT, hasScheduleError && "border-destructive")}
            />
            <p className="mt-1 text-micro text-fg-subtle">
              {t("Leave blank to keep accepting responses indefinitely.")}
            </p>
          </div>
        </div>

        <div className="mt-4 border-t border-border pt-4">
          <p className="mb-2 text-caption font-medium text-fg-muted">{t("Response limit per user")}</p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            <label
              className={cn(
                "flex cursor-pointer items-start gap-2.5 rounded-control border p-3 transition-colors",
                allowMultipleSubmissions
                  ? "border-accent bg-accent-bg/40"
                  : "border-border bg-surface-muted/40 hover:bg-surface-raised",
              )}
            >
              <input
                type="radio"
                name="feedback-submission-limit"
                checked={allowMultipleSubmissions}
                onChange={() => onFormChange({ allow_multiple_submissions: true })}
                className="mt-0.5 size-4 accent-accent"
              />
              <div>
                <p className="text-caption font-semibold text-fg">{t("Allow multiple submissions")}</p>
                <p className="mt-0.5 text-micro text-fg-subtle">
                  {t("Users can submit this form as many times as they want.")}
                </p>
              </div>
            </label>

            <label
              className={cn(
                "flex cursor-pointer items-start gap-2.5 rounded-control border p-3 transition-colors",
                !allowMultipleSubmissions
                  ? "border-accent bg-accent-bg/40"
                  : "border-border bg-surface-muted/40 hover:bg-surface-raised",
              )}
            >
              <input
                type="radio"
                name="feedback-submission-limit"
                checked={!allowMultipleSubmissions}
                onChange={() => onFormChange({ allow_multiple_submissions: false })}
                className="mt-0.5 size-4 accent-accent"
              />
              <div>
                <p className="text-caption font-semibold text-fg">{t("Limit to 1 response per user")}</p>
                <p className="mt-0.5 text-micro text-fg-subtle">
                  {t("Each account can only submit once. Past responses stay viewable in read-only mode.")}
                </p>
              </div>
            </label>
          </div>
        </div>
      </section>

      <section className="rounded-card border border-border bg-surface p-5 shadow-card">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <UsersThree size={17} weight="bold" className="text-accent" />
            <h2 className="text-h2 font-semibold text-fg">{t("Form target audience")}</h2>
          </div>
          <p className="text-caption text-fg-subtle">
            {t("Restrict who can see this form at all; individual questions can still narrow further.")}
          </p>
        </div>
        <AudienceEditor
          mode={audienceMode}
          plans={audiencePlans}
          segments={audienceSegments}
          emails={audienceEmails}
          hasError={hasFormAudienceError}
          hintText={t("Users only see this form if they pass this gate AND match at least one active question below.")}
          onChange={onFormChange}
        />
      </section>

      {questions.length === 0 ? (
        <div className="rounded-card border border-dashed border-border bg-surface p-8 text-center">
          <p className="text-body font-semibold text-fg">{t("No questions yet")}</p>
          <p className="mt-1 text-caption text-fg-muted">
            {t("Add your first question below to start building the feedback form.")}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {questions.map((q, idx) => (
            <QuestionCard
              key={q.id}
              question={q}
              index={idx}
              total={questions.length}
              responseCount={questionResponseCounts[q.id] ?? 0}
              errors={errors.filter((e) => e.scope === "question" && e.questionIndex === idx)}
              onChange={(next) => updateQuestion(idx, next)}
              onMoveUp={() => moveQuestion(idx, idx - 1)}
              onMoveDown={() => moveQuestion(idx, idx + 1)}
              onDuplicate={() => duplicateQuestion(idx)}
              onDelete={() => deleteQuestion(idx)}
            />
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface p-3.5 shadow-card">
        <button
          type="button"
          disabled={questions.length >= FEEDBACK_MAX_QUESTIONS}
          onClick={() => addQuestion("multiple_choice")}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-control bg-accent px-3.5 py-2 text-caption font-semibold text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Plus size={15} weight="bold" />
          {t("Add question")}
        </button>
        <div className="flex flex-wrap items-center gap-1.5">
          {FEEDBACK_QUESTION_TYPES.map((type) => (
            <button
              key={type}
              type="button"
              disabled={questions.length >= FEEDBACK_MAX_QUESTIONS}
              onClick={() => addQuestion(type)}
              className="cursor-pointer rounded-control border border-border bg-surface-muted px-2.5 py-1.5 text-caption font-medium text-fg-muted transition hover:bg-surface-raised hover:text-fg disabled:cursor-not-allowed disabled:opacity-50"
            >
              + {t(QUESTION_TYPE_LABELS[type])}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
