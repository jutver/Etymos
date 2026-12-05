import {
  ArrowDown,
  ArrowUp,
  Copy,
  Info,
  Plus,
  Star,
  Trash,
  UploadSimple,
  X,
} from "@phosphor-icons/react";
import {
  FEEDBACK_FILE_CATEGORIES,
  FEEDBACK_FILE_MAX_BYTES,
  FEEDBACK_QUESTION_TYPES,
  OPTION_LABEL_MAX_LENGTH,
  QUESTION_DESC_MAX_LENGTH,
  QUESTION_PROMPT_MAX_LENGTH,
  SCALE_LABEL_MAX_LENGTH,
  cn,
  defaultConfigForQuestionType,
  makeOptionId,
  type AdminFeedbackQuestion,
  type FeedbackFileCategory,
  type FeedbackFormValidationError,
  type FeedbackOption,
  type FeedbackQuestionType,
} from "@etymos/shared";
import { Switch } from "../../components/Switch";
import { t, tr } from "../../lib/i18n";
import { AudienceEditor } from "./AudienceEditor";

export const QUESTION_TYPE_LABELS: Record<FeedbackQuestionType, string> = {
  short_answer: tr("Short answer"),
  paragraph: tr("Paragraph"),
  multiple_choice: tr("Multiple choice"),
  checkboxes: tr("Checkboxes"),
  dropdown: tr("Dropdown"),
  linear_scale: tr("Linear scale"),
  star_rating: tr("Star rating"),
  file_upload: tr("File upload"),
};

const FILE_CATEGORY_LABELS: Record<FeedbackFileCategory, string> = {
  image: tr("Images (JPG, PNG, WebP, GIF)"),
  pdf: tr("PDF documents (.pdf)"),
  document: tr("Word & RTF documents (.doc, .docx, .rtf)"),
  spreadsheet: tr("Spreadsheets & CSV (.xls, .xlsx, .csv)"),
  text: tr("Plain text (.txt)"),
};

const INPUT =
  "w-full rounded-control border border-border bg-surface-muted px-3 py-2 text-body text-fg outline-none focus-visible:border-accent";

interface QuestionCardProps {
  question: AdminFeedbackQuestion;
  index: number;
  total: number;
  responseCount?: number;
  errors: FeedbackFormValidationError[];
  onChange: (next: AdminFeedbackQuestion) => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

const VALIDATION_ERROR_TEXT: Record<FeedbackFormValidationError["code"], string> = {
  form_title_required: tr("Enter a form title in English or Vietnamese."),
  form_title_too_long: tr("Form title must be 200 characters or fewer."),
  form_description_too_long: tr("Form description must be 2,000 characters or fewer."),
  schedule_window_invalid: tr("Close time must be after open time."),
  publish_requires_question: tr("Add at least one question before making Feedback visible."),
  form_archived_cannot_publish: tr("Restore this archived form before making it visible on the user site."),
  form_audience_empty_target: tr("Form target audience requires at least one customer plan, segment, or email."),
  questions_too_many: tr("A feedback form can contain at most 100 questions."),
  question_prompt_required: tr("Enter a question prompt in English or Vietnamese."),
  question_prompt_too_long: tr("Question prompt must be 500 characters or fewer."),
  question_description_too_long: tr("Helper description must be 1,000 characters or fewer."),
  options_min_two: tr("Add at least two options."),
  options_max_fifty: tr("A question can have at most 50 options."),
  option_id_invalid: tr("Each option needs a valid unique identifier."),
  option_label_required: tr("Every option needs text in English or Vietnamese."),
  option_label_too_long: tr("Option text must be 200 characters or fewer."),
  scale_bounds_invalid: tr("Linear scale minimum must be lower than maximum (0–1 to 2–10)."),
  scale_label_too_long: tr("Scale labels must be 100 characters or fewer."),
  star_max_invalid: tr("Star rating count must be between 3 and 10."),
  file_max_size_invalid: tr("Uploaded file size limit must be between 1 byte and 5 MB."),
  file_categories_invalid: tr("Select valid allowed file types."),
  audience_empty_target: tr("Select at least one customer plan, segment, or email, or switch to All signed-in users."),
};

export function validationErrorMessage(code: FeedbackFormValidationError["code"]): string {
  return t(VALIDATION_ERROR_TEXT[code]);
}

export function QuestionCard({
  question,
  index,
  total,
  responseCount = 0,
  errors,
  onChange,
  onMoveUp,
  onMoveDown,
  onDuplicate,
  onDelete,
}: QuestionCardProps) {
  const isChoice =
    question.question_type === "multiple_choice" ||
    question.question_type === "checkboxes" ||
    question.question_type === "dropdown";
  const options = question.config.options ?? [];

  function patchConfig(patch: Partial<AdminFeedbackQuestion["config"]>) {
    onChange({ ...question, config: { ...question.config, ...patch } });
  }

  function updateOption(optIndex: number, patch: Partial<FeedbackOption>) {
    const next = options.map((opt, idx) => (idx === optIndex ? { ...opt, ...patch } : opt));
    patchConfig({ options: next });
  }

  function moveOption(from: number, to: number) {
    if (to < 0 || to >= options.length) return;
    const next = [...options];
    const [moved] = next.splice(from, 1);
    if (moved) next.splice(to, 0, moved);
    patchConfig({ options: next });
  }

  function addOption() {
    if (options.length >= 50) return;
    patchConfig({
      options: [...options, { id: makeOptionId(), label: "", label_vi: "" }],
    });
  }

  function removeOption(optIndex: number) {
    patchConfig({ options: options.filter((_, idx) => idx !== optIndex) });
  }

  const audienceError = errors.some((e) => e.code === "audience_empty_target");

  return (
    <section
      className={cn(
        "rounded-card border bg-surface p-5 shadow-card transition-colors",
        errors.length > 0 ? "border-destructive/60" : "border-border",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex size-7 items-center justify-center rounded-full bg-accent-bg font-mono text-caption font-semibold text-accent">
            {index + 1}
          </span>
          <select
            aria-label={t("Question type")}
            value={question.question_type}
            onChange={(e) => {
              const nextType = e.target.value as FeedbackQuestionType;
              onChange({
                ...question,
                question_type: nextType,
                config: defaultConfigForQuestionType(nextType, question.config),
              });
            }}
            className="rounded-control border border-border bg-surface-muted px-3 py-1.5 text-body font-medium text-fg outline-none focus-visible:border-accent"
          >
            {FEEDBACK_QUESTION_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(QUESTION_TYPE_LABELS[type])}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onMoveUp}
            disabled={index === 0}
            aria-label={t("Move question up")}
            title={t("Move up")}
            className="rounded-control border border-border p-1.5 text-fg-muted transition hover:bg-surface-raised hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ArrowUp size={15} />
          </button>
          <button
            type="button"
            onClick={onMoveDown}
            disabled={index === total - 1}
            aria-label={t("Move question down")}
            title={t("Move down")}
            className="rounded-control border border-border p-1.5 text-fg-muted transition hover:bg-surface-raised hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ArrowDown size={15} />
          </button>
          <button
            type="button"
            onClick={onDuplicate}
            aria-label={t("Duplicate question")}
            title={t("Duplicate")}
            className="rounded-control border border-border p-1.5 text-fg-muted transition hover:bg-surface-raised hover:text-fg"
          >
            <Copy size={15} />
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label={t("Delete question")}
            title={t("Delete")}
            className="rounded-control border border-border p-1.5 text-destructive transition hover:bg-destructive-bg"
          >
            <Trash size={15} />
          </button>
        </div>
      </div>

      {responseCount > 0 && (
        <p className="mt-3 flex items-center gap-1.5 rounded-control bg-info-bg/70 px-3 py-2 text-caption text-info">
          <Info size={15} weight="fill" className="shrink-0" />
          <span>
            {t("{{count}} recorded answer(s) use this question. Past submissions stay preserved even if you edit or delete it.", {
              count: responseCount,
            })}
          </span>
        </p>
      )}

      {errors.length > 0 && (
        <ul className="mt-3 space-y-1 rounded-control bg-destructive-bg px-3 py-2 text-caption text-destructive">
          {errors.map((err, errIdx) => (
            <li key={`${err.code}-${errIdx}`}>{validationErrorMessage(err.code)}</li>
          ))}
        </ul>
      )}

      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <div>
          <label className="mb-1 block text-caption font-medium text-fg-muted">
            {t("Question prompt (English)")}
          </label>
          <input
            type="text"
            maxLength={QUESTION_PROMPT_MAX_LENGTH}
            value={question.prompt}
            onChange={(e) => onChange({ ...question, prompt: e.target.value })}
            placeholder={t("e.g. How helpful was the similarity report?")}
            className={INPUT}
          />
        </div>
        <div>
          <label className="mb-1 block text-caption font-medium text-fg-muted">
            {t("Question prompt (Vietnamese)")}
          </label>
          <input
            type="text"
            maxLength={QUESTION_PROMPT_MAX_LENGTH}
            value={question.prompt_vi}
            onChange={(e) => onChange({ ...question, prompt_vi: e.target.value })}
            placeholder={t("e.g. Báo cáo kiểm tra có hữu ích với bạn không?")}
            className={INPUT}
          />
        </div>
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div>
          <label className="mb-1 block text-caption font-medium text-fg-muted">
            {t("Helper text (English, optional)")}
          </label>
          <input
            type="text"
            maxLength={QUESTION_DESC_MAX_LENGTH}
            value={question.description}
            onChange={(e) => onChange({ ...question, description: e.target.value })}
            placeholder={t("Optional clarification shown under the question")}
            className={INPUT}
          />
        </div>
        <div>
          <label className="mb-1 block text-caption font-medium text-fg-muted">
            {t("Helper text (Vietnamese, optional)")}
          </label>
          <input
            type="text"
            maxLength={QUESTION_DESC_MAX_LENGTH}
            value={question.description_vi}
            onChange={(e) => onChange({ ...question, description_vi: e.target.value })}
            placeholder={t("Mô tả ngắn gọn (không bắt buộc)")}
            className={INPUT}
          />
        </div>
      </div>

      {/* Type-specific settings */}
      <div className="mt-4">
        {question.question_type === "short_answer" && (
          <div className="rounded-control border border-dashed border-border bg-surface-muted/40 px-3 py-2 text-caption text-fg-muted">
            {t("Users see a single-line text input (up to 300 characters).")}
          </div>
        )}

        {question.question_type === "paragraph" && (
          <div className="rounded-control border border-dashed border-border bg-surface-muted/40 px-3 py-2 text-caption text-fg-muted">
            {t("Users see a multi-line text area (up to 5,000 characters).")}
          </div>
        )}

        {isChoice && (
          <div className="space-y-2 rounded-control border border-border bg-surface-muted/30 p-3">
            <div className="flex items-center justify-between">
              <p className="text-caption font-medium text-fg-muted">{t("Options")}</p>
              <span className="text-micro text-fg-subtle">{t("Fill at least one language per option")}</span>
            </div>

            <div className="space-y-2">
              {options.map((opt, optIdx) => (
                <div key={opt.id} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                  <span className="w-5 text-center font-mono text-caption text-fg-subtle">
                    {optIdx + 1}.
                  </span>
                  <input
                    type="text"
                    maxLength={OPTION_LABEL_MAX_LENGTH}
                    value={opt.label}
                    onChange={(e) => updateOption(optIdx, { label: e.target.value })}
                    placeholder={t("Option {{n}} (EN)", { n: optIdx + 1 })}
                    className={INPUT}
                  />
                  <input
                    type="text"
                    maxLength={OPTION_LABEL_MAX_LENGTH}
                    value={opt.label_vi}
                    onChange={(e) => updateOption(optIdx, { label_vi: e.target.value })}
                    placeholder={t("Option {{n}} (VI)", { n: optIdx + 1 })}
                    className={INPUT}
                  />
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => moveOption(optIdx, optIdx - 1)}
                      disabled={optIdx === 0}
                      aria-label={t("Move option up")}
                      className="rounded-control border border-border p-1.5 text-fg-muted hover:bg-surface-raised disabled:opacity-40"
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveOption(optIdx, optIdx + 1)}
                      disabled={optIdx === options.length - 1}
                      aria-label={t("Move option down")}
                      className="rounded-control border border-border p-1.5 text-fg-muted hover:bg-surface-raised disabled:opacity-40"
                    >
                      <ArrowDown size={13} />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeOption(optIdx)}
                      disabled={options.length <= 2}
                      aria-label={t("Remove option")}
                      className="rounded-control border border-border p-1.5 text-fg-muted hover:bg-destructive-bg hover:text-destructive disabled:opacity-40"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={addOption}
                disabled={options.length >= 50}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border border-border bg-surface px-3 py-1.5 text-caption font-medium text-fg transition hover:bg-surface-raised disabled:opacity-50"
              >
                <Plus size={14} weight="bold" />
                {t("Add option")}
              </button>

              {question.question_type !== "dropdown" && (
                <label className="inline-flex cursor-pointer items-center gap-2 text-caption text-fg-muted">
                  <input
                    type="checkbox"
                    checked={Boolean(question.config.allow_other)}
                    onChange={(e) => patchConfig({ allow_other: e.target.checked })}
                    className="size-4 accent-accent"
                  />
                  {t("Include \"Other\" write-in option")}
                </label>
              )}
            </div>
          </div>
        )}

        {question.question_type === "linear_scale" && (
          <div className="space-y-3 rounded-control border border-border bg-surface-muted/30 p-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-caption text-fg-muted">
                <span>{t("From")}</span>
                <select
                  value={question.config.min ?? 1}
                  onChange={(e) => patchConfig({ min: Number(e.target.value) })}
                  className="rounded-control border border-border bg-surface px-2.5 py-1 text-body text-fg"
                >
                  <option value={0}>0</option>
                  <option value={1}>1</option>
                </select>
              </label>
              <label className="flex items-center gap-2 text-caption text-fg-muted">
                <span>{t("To")}</span>
                <select
                  value={question.config.max ?? 5}
                  onChange={(e) => patchConfig({ max: Number(e.target.value) })}
                  className="rounded-control border border-border bg-surface px-2.5 py-1 text-body text-fg"
                >
                  {[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              <input
                type="text"
                maxLength={SCALE_LABEL_MAX_LENGTH}
                value={question.config.min_label ?? ""}
                onChange={(e) => patchConfig({ min_label: e.target.value })}
                placeholder={t("Low label (EN, optional)")}
                className={INPUT}
              />
              <input
                type="text"
                maxLength={SCALE_LABEL_MAX_LENGTH}
                value={question.config.min_label_vi ?? ""}
                onChange={(e) => patchConfig({ min_label_vi: e.target.value })}
                placeholder={t("Low label (VI, optional)")}
                className={INPUT}
              />
              <input
                type="text"
                maxLength={SCALE_LABEL_MAX_LENGTH}
                value={question.config.max_label ?? ""}
                onChange={(e) => patchConfig({ max_label: e.target.value })}
                placeholder={t("High label (EN, optional)")}
                className={INPUT}
              />
              <input
                type="text"
                maxLength={SCALE_LABEL_MAX_LENGTH}
                value={question.config.max_label_vi ?? ""}
                onChange={(e) => patchConfig({ max_label_vi: e.target.value })}
                placeholder={t("High label (VI, optional)")}
                className={INPUT}
              />
            </div>
          </div>
        )}

        {question.question_type === "star_rating" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border bg-surface-muted/30 p-3">
            <label className="flex items-center gap-2 text-caption text-fg-muted">
              <span>{t("Number of stars")}</span>
              <select
                value={question.config.max ?? 5}
                onChange={(e) => patchConfig({ max: Number(e.target.value) })}
                className="rounded-control border border-border bg-surface px-2.5 py-1 text-body text-fg"
              >
                {[3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center gap-1 text-warning">
              {Array.from({ length: question.config.max ?? 5 }, (_, i) => (
                <Star key={i} size={18} weight="fill" />
              ))}
            </div>
          </div>
        )}

        {question.question_type === "file_upload" && (
          <div className="space-y-3 rounded-control border border-border bg-surface-muted/30 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-caption font-medium text-fg">
                <UploadSimple size={15} className="text-accent" />
                {t("Maximum file size: 5 MB")}
              </span>
              <span className="text-micro text-fg-subtle">
                {t("1 file per response · Stored privately")}
              </span>
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 text-caption text-fg-muted">
              <input
                type="checkbox"
                checked={(question.config.allowed_categories ?? []).length > 0}
                onChange={(e) =>
                  patchConfig({
                    max_size_bytes: FEEDBACK_FILE_MAX_BYTES,
                    allowed_categories: e.target.checked ? ["image", "pdf"] : [],
                  })
                }
                className="size-4 accent-accent"
              />
              {t("Allow only specific file types")}
            </label>

            {(question.config.allowed_categories ?? []).length > 0 ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {FEEDBACK_FILE_CATEGORIES.map((cat) => {
                  const selected = question.config.allowed_categories ?? [];
                  const checked = selected.includes(cat);
                  return (
                    <label
                      key={cat}
                      className="flex cursor-pointer items-center gap-2 rounded-control border border-border bg-surface px-2.5 py-1.5 text-caption text-fg-muted"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const next = e.target.checked
                            ? [...selected, cat]
                            : selected.filter((c) => c !== cat);
                          patchConfig({
                            max_size_bytes: FEEDBACK_FILE_MAX_BYTES,
                            allowed_categories: next,
                          });
                        }}
                        className="size-4 accent-accent"
                      />
                      <span>{t(FILE_CATEGORY_LABELS[cat])}</span>
                    </label>
                  );
                })}
              </div>
            ) : (
              <p className="text-micro text-fg-subtle">
                {t("Accepts all safe document, spreadsheet, PDF, plain text, and image files up to 5 MB.")}
              </p>
            )}
          </div>
        )}
      </div>

      <div className="mt-4">
        <AudienceEditor
          mode={question.audience_mode}
          plans={question.audience_plans}
          segments={question.audience_segments}
          emails={question.audience_emails}
          hasError={audienceError}
          onChange={(patch) => onChange({ ...question, ...patch })}
        />
      </div>

      <div className="mt-4 flex items-center justify-end gap-2.5 border-t border-border pt-3">
        <span className="text-caption font-medium text-fg-muted">{t("Required")}</span>
        <Switch
          checked={question.required}
          onChange={(required) => onChange({ ...question, required })}
        />
      </div>
    </section>
  );
}
