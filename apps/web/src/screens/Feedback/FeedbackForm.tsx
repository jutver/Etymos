import { useState, type FormEvent } from "react";
import { m } from "motion/react";
import { CheckCircle, Clock, PaperPlaneTilt, Paperclip, Star, UploadSimple, X } from "@phosphor-icons/react";
import {
  OTHER_TEXT_MAX_LENGTH,
  PARAGRAPH_MAX_LENGTH,
  SHORT_ANSWER_MAX_LENGTH,
  allowedAcceptAttrForQuestion,
  cn,
  formatFileSize,
  pickBilingual,
  validateSelectedFeedbackFile,
  validateUserFeedbackAnswers,
  type FeedbackAnswerErrorCode,
  type FeedbackAnswerInput,
  type FeedbackLanguage,
  type FeedbackQuestionPublic,
} from "@etymos/shared";
import { Button } from "../../components/ui/Button";
import { useAuth } from "../../lib/auth";
import { currentLocale, getLanguage, t } from "../../lib/i18n";
import {
  FEEDBACK_ANSWER_ERROR_MESSAGES,
  friendlyFeedbackWebError,
  submitUserFeedback,
  uploadFeedbackFile,
  type UploadedFeedbackFile,
} from "../../lib/feedbackQueries";
import { useAppStore } from "../../lib/store";

interface FeedbackFormProps {
  formId: number;
  title: string;
  titleVi: string;
  description: string;
  descriptionVi: string;
  allowMultiple?: boolean;
  opensAt?: string | null;
  closesAt?: string | null;
  questions: FeedbackQuestionPublic[];
  onSubmitted: () => Promise<void> | void;
  onViewHistory: () => void;
}

function formatScheduleTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Date(ms).toLocaleString(currentLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function makeSubmissionKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "00000000-0000-4000-8000-" + Math.random().toString(16).slice(2, 14).padEnd(12, "0");
}

export function FeedbackForm({
  formId,
  title,
  titleVi,
  description,
  descriptionVi,
  allowMultiple = true,
  opensAt = null,
  closesAt = null,
  questions,
  onSubmitted,
  onViewHistory,
}: FeedbackFormProps) {
  const lang = getLanguage() as FeedbackLanguage;
  const { user } = useAuth();
  const pushToast = useAppStore((s) => s.pushToast);

  const [submissionKey, setSubmissionKey] = useState<string>(() => makeSubmissionKey());
  const [answers, setAnswers] = useState<Record<string, FeedbackAnswerInput>>({});
  const [pendingFiles, setPendingFiles] = useState<Record<string, File>>({});
  const [uploadedFiles, setUploadedFiles] = useState<
    Record<string, { file: File; meta: UploadedFeedbackFile }>
  >({});
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, FeedbackAnswerErrorCode>>({});
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submittedOk, setSubmittedOk] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const resolvedTitle = pickBilingual(title, titleVi, lang);
  const resolvedDesc = pickBilingual(description, descriptionVi, lang);

  function setAnswer(questionId: string, next: FeedbackAnswerInput) {
    setAnswers((prev) => ({ ...prev, [questionId]: next }));
    setErrors((prev) => {
      if (!(questionId in prev)) return prev;
      const clone = { ...prev };
      delete clone[questionId];
      return clone;
    });
  }

  function handleFileSelect(q: FeedbackQuestionPublic, file: File | null) {
    if (!file) return;
    const check = validateSelectedFeedbackFile(file, q.config);
    if (!check.ok) {
      setPendingFiles((prev) => {
        const clone = { ...prev };
        delete clone[q.id];
        return clone;
      });
      setUploadedFiles((prev) => {
        const clone = { ...prev };
        delete clone[q.id];
        return clone;
      });
      setAnswers((prev) => ({ ...prev, [q.id]: {} }));
      setErrors((prev) => ({ ...prev, [q.id]: check.code }));
      return;
    }

    setPendingFiles((prev) => ({ ...prev, [q.id]: file }));
    setUploadedFiles((prev) => {
      const clone = { ...prev };
      delete clone[q.id];
      return clone;
    });
    setAnswer(q.id, {
      file_name: file.name,
      mime_type: check.mimeType,
      size_bytes: file.size,
    });
  }

  function handleRemoveFile(questionId: string) {
    setPendingFiles((prev) => {
      const clone = { ...prev };
      delete clone[questionId];
      return clone;
    });
    setUploadedFiles((prev) => {
      const clone = { ...prev };
      delete clone[questionId];
      return clone;
    });
    setAnswer(questionId, {});
  }

  function handleStartAnother() {
    setAnswers({});
    setPendingFiles({});
    setUploadedFiles({});
    setDragOverId(null);
    setErrors({});
    setSubmitError(null);
    setSubmissionKey(makeSubmissionKey());
    setSubmittedOk(false);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting || uploading) return;

    const validation = validateUserFeedbackAnswers(questions, answers);
    setErrors(validation);
    const firstErrorId = Object.keys(validation)[0];
    if (firstErrorId) {
      document.getElementById(`fb-q-${firstErrorId}`)?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      return;
    }

    const fileQuestions = questions.filter(
      (q) => q.question_type === "file_upload" && Boolean(pendingFiles[q.id]),
    );
    if (fileQuestions.length > 0 && !user?.id) {
      const msg = t("You must be signed in to upload files.");
      setSubmitError(msg);
      pushToast({ kind: "error", title: msg });
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const finalAnswers: Record<string, FeedbackAnswerInput> = { ...answers };
      if (fileQuestions.length > 0 && user?.id) {
        setUploading(true);
        const nextUploaded = { ...uploadedFiles };
        for (const q of fileQuestions) {
          const pickedFile = pendingFiles[q.id];
          if (!pickedFile) continue;
          const cached = nextUploaded[q.id];
          const meta =
            cached && cached.file === pickedFile
              ? cached.meta
              : await uploadFeedbackFile(user.id, submissionKey, q.id, pickedFile, q.config);
          nextUploaded[q.id] = { file: pickedFile, meta };
          finalAnswers[q.id] = meta;
        }
        setUploadedFiles(nextUploaded);
        setUploading(false);
      }

      await submitUserFeedback(formId, submissionKey, finalAnswers);
      setSubmittedOk(true);
      await onSubmitted();
    } catch (err) {
      const msg = friendlyFeedbackWebError(err);
      setSubmitError(msg);
      pushToast({ kind: "error", title: msg });
    } finally {
      setUploading(false);
      setSubmitting(false);
    }
  }

  if (submittedOk) {
    return (
      <m.div
        initial={{ opacity: 0, scale: 0.96, y: 8 }}
        animate={{
          opacity: 1,
          scale: 1,
          y: 0,
          transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
        }}
        className="studio-card rounded-[var(--radius-card-lg)] border border-line bg-white p-8 text-center"
      >
        <CheckCircle size={40} weight="fill" className="mx-auto text-success" />
        <h2 className="mt-3 text-lg font-semibold text-navy-900">
          {t("Thank you for your feedback!")}
        </h2>
        <p className="mx-auto mt-1.5 max-w-md text-sm text-ink-500">
          {allowMultiple
            ? t("Your response has been recorded. You can submit another response anytime or review your previous submissions.")
            : t("Your response has been recorded. You can review your submission anytime in read-only mode.")}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {allowMultiple && (
            <Button type="button" onClick={handleStartAnother}>
              {t("Submit another response")}
            </Button>
          )}
          <Button type="button" variant={allowMultiple ? "outline" : "primary"} onClick={onViewHistory}>
            {t("View my submissions")}
          </Button>
        </div>
      </m.div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <m.div
        initial={{ opacity: 0, y: 10 }}
        animate={{
          opacity: 1,
          y: 0,
          transition: { duration: 0.26, ease: [0.22, 1, 0.36, 1] },
        }}
        className="studio-card rounded-[var(--radius-card-lg)] border border-t-4 border-line border-t-brand-500 bg-white p-6"
      >
        <h2 className="text-xl font-bold text-navy-900">{resolvedTitle}</h2>
        {resolvedDesc && (
          <p className="mt-2 whitespace-pre-line text-sm text-ink-600">{resolvedDesc}</p>
        )}
        {(opensAt || closesAt || !allowMultiple) && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-500">
            {opensAt && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-0.5">
                <Clock size={13} className="shrink-0 text-ink-400" />
                {t("Opens: {{when}}", { when: formatScheduleTime(opensAt) })}
              </span>
            )}
            {closesAt && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-muted px-2.5 py-0.5">
                <Clock size={13} className="shrink-0 text-ink-400" />
                {t("Closes: {{when}}", { when: formatScheduleTime(closesAt) })}
              </span>
            )}
            {!allowMultiple && (
              <span className="rounded-full bg-surface-muted px-2.5 py-0.5">
                {t("Limit: 1 response per account")}
              </span>
            )}
          </div>
        )}
        <p className="mt-3 text-xs text-ink-400">
          <span className="text-severity-high">*</span> {t("Indicates a required question")}
        </p>
      </m.div>

      {submitError && (
        <div
          role="alert"
          className="rounded-[var(--radius-card)] border border-severity-high-line bg-severity-high-bg px-4 py-3 text-sm text-severity-high"
        >
          {submitError}
        </div>
      )}

      {questions.map((q, idx) => {
        const promptText = pickBilingual(q.prompt, q.prompt_vi, lang);
        const helpText = pickBilingual(q.description, q.description_vi, lang);
        const input = answers[q.id] ?? {};
        const errCode = errors[q.id];
        const allowOther = q.question_type !== "dropdown" && Boolean(q.config.allow_other);
        const options = q.config.options ?? [];

        return (
          <m.div
            key={q.id}
            id={`fb-q-${q.id}`}
            initial={{ opacity: 0, y: 12 }}
            animate={{
              opacity: 1,
              y: 0,
              transition: {
                duration: 0.26,
                delay: Math.min(idx + 1, 6) * 0.04,
                ease: [0.22, 1, 0.36, 1],
              },
            }}
            className={cn(
              "studio-card rounded-[var(--radius-card-lg)] border bg-white p-6 transition-colors",
              errCode ? "border-severity-high-line" : "border-line",
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-base font-semibold text-navy-900">
                {promptText}
                {q.required && <span className="ml-1 text-severity-high">*</span>}
              </h3>
            </div>
            {helpText && (
              <p className="mt-1 whitespace-pre-line text-sm text-ink-500">{helpText}</p>
            )}

            <div className="mt-4">
              {q.question_type === "short_answer" && (
                <div>
                  <input
                    type="text"
                    maxLength={SHORT_ANSWER_MAX_LENGTH}
                    value={input.text ?? ""}
                    onChange={(e) => setAnswer(q.id, { text: e.target.value })}
                    placeholder={t("Your answer")}
                    className="w-full rounded-[var(--radius-input)] border border-line bg-surface-tint px-3.5 py-2.5 text-sm text-navy-900 outline-none focus:border-brand-500 focus:bg-white"
                  />
                  <p className="mt-1 text-right text-xs text-ink-400">
                    {(input.text ?? "").length}/{SHORT_ANSWER_MAX_LENGTH}
                  </p>
                </div>
              )}

              {q.question_type === "paragraph" && (
                <div>
                  <textarea
                    rows={4}
                    maxLength={PARAGRAPH_MAX_LENGTH}
                    value={input.text ?? ""}
                    onChange={(e) => setAnswer(q.id, { text: e.target.value })}
                    placeholder={t("Share your thoughts in detail…")}
                    className="w-full rounded-[var(--radius-input)] border border-line bg-surface-tint px-3.5 py-2.5 text-sm text-navy-900 outline-none focus:border-brand-500 focus:bg-white"
                  />
                  <p className="mt-1 text-right text-xs text-ink-400">
                    {(input.text ?? "").length}/{PARAGRAPH_MAX_LENGTH}
                  </p>
                </div>
              )}

              {q.question_type === "multiple_choice" && (
                <div className="space-y-2.5" role="radiogroup" aria-label={promptText}>
                  {options.map((opt) => {
                    const checked = !input.other_selected && input.option_id === opt.id;
                    return (
                      <label
                        key={opt.id}
                        className={cn(
                          "flex cursor-pointer items-center gap-3 rounded-[var(--radius-input)] border px-3.5 py-2.5 text-sm transition-colors",
                          checked
                            ? "border-brand-500 bg-brand-100/40 text-navy-900"
                            : "border-line bg-white text-ink-700 hover:bg-surface-tint",
                        )}
                      >
                        <input
                          type="radio"
                          name={`mc-${q.id}`}
                          checked={checked}
                          onChange={() =>
                            setAnswer(q.id, { option_id: opt.id, other_selected: false, other_text: "" })
                          }
                          className="size-4 accent-brand-500"
                        />
                        <span>{pickBilingual(opt.label, opt.label_vi, lang)}</span>
                      </label>
                    );
                  })}

                  {allowOther && (
                    <div
                      className={cn(
                        "rounded-[var(--radius-input)] border px-3.5 py-2.5 transition-colors",
                        input.other_selected
                          ? "border-brand-500 bg-brand-100/40"
                          : "border-line bg-white",
                      )}
                    >
                      <label className="flex cursor-pointer items-center gap-3 text-sm text-ink-700">
                        <input
                          type="radio"
                          name={`mc-${q.id}`}
                          checked={Boolean(input.other_selected)}
                          onChange={() =>
                            setAnswer(q.id, {
                              option_id: null,
                              other_selected: true,
                              other_text: input.other_text ?? "",
                            })
                          }
                          className="size-4 accent-brand-500"
                        />
                        <span>{t("Other")}</span>
                      </label>
                      {input.other_selected && (
                        <input
                          type="text"
                          maxLength={OTHER_TEXT_MAX_LENGTH}
                          value={input.other_text ?? ""}
                          onChange={(e) =>
                            setAnswer(q.id, {
                              option_id: null,
                              other_selected: true,
                              other_text: e.target.value,
                            })
                          }
                          placeholder={t("Please specify…")}
                          className="mt-2.5 w-full rounded-[var(--radius-input)] border border-line bg-white px-3 py-2 text-sm text-navy-900 outline-none focus:border-brand-500"
                        />
                      )}
                    </div>
                  )}

                  {!q.required && (input.option_id || input.other_selected) && (
                    <button
                      type="button"
                      onClick={() => setAnswer(q.id, {})}
                      className="text-xs font-medium text-ink-400 hover:text-ink-700"
                    >
                      {t("Clear selection")}
                    </button>
                  )}
                </div>
              )}

              {q.question_type === "checkboxes" && (
                <div className="space-y-2.5">
                  {options.map((opt) => {
                    const selected = input.option_ids ?? [];
                    const checked = selected.includes(opt.id);
                    return (
                      <label
                        key={opt.id}
                        className={cn(
                          "flex cursor-pointer items-center gap-3 rounded-[var(--radius-input)] border px-3.5 py-2.5 text-sm transition-colors",
                          checked
                            ? "border-brand-500 bg-brand-100/40 text-navy-900"
                            : "border-line bg-white text-ink-700 hover:bg-surface-tint",
                        )}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            const nextIds = checked
                              ? selected.filter((id) => id !== opt.id)
                              : [...selected, opt.id];
                            setAnswer(q.id, { ...input, option_ids: nextIds });
                          }}
                          className="size-4 accent-brand-500"
                        />
                        <span>{pickBilingual(opt.label, opt.label_vi, lang)}</span>
                      </label>
                    );
                  })}

                  {allowOther && (
                    <div
                      className={cn(
                        "rounded-[var(--radius-input)] border px-3.5 py-2.5 transition-colors",
                        input.other_selected
                          ? "border-brand-500 bg-brand-100/40"
                          : "border-line bg-white",
                      )}
                    >
                      <label className="flex cursor-pointer items-center gap-3 text-sm text-ink-700">
                        <input
                          type="checkbox"
                          checked={Boolean(input.other_selected)}
                          onChange={(e) =>
                            setAnswer(q.id, {
                              ...input,
                              other_selected: e.target.checked,
                              other_text: e.target.checked ? (input.other_text ?? "") : "",
                            })
                          }
                          className="size-4 accent-brand-500"
                        />
                        <span>{t("Other")}</span>
                      </label>
                      {input.other_selected && (
                        <input
                          type="text"
                          maxLength={OTHER_TEXT_MAX_LENGTH}
                          value={input.other_text ?? ""}
                          onChange={(e) =>
                            setAnswer(q.id, {
                              ...input,
                              other_selected: true,
                              other_text: e.target.value,
                            })
                          }
                          placeholder={t("Please specify…")}
                          className="mt-2.5 w-full rounded-[var(--radius-input)] border border-line bg-white px-3 py-2 text-sm text-navy-900 outline-none focus:border-brand-500"
                        />
                      )}
                    </div>
                  )}
                </div>
              )}

              {q.question_type === "dropdown" && (
                <select
                  value={input.option_id ?? ""}
                  onChange={(e) =>
                    setAnswer(q.id, e.target.value ? { option_id: e.target.value } : {})
                  }
                  className="w-full rounded-[var(--radius-input)] border border-line bg-surface-tint px-3.5 py-2.5 text-sm text-navy-900 outline-none focus:border-brand-500 focus:bg-white sm:max-w-md"
                >
                  <option value="">{t("Choose an option")}</option>
                  {options.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {pickBilingual(opt.label, opt.label_vi, lang)}
                    </option>
                  ))}
                </select>
              )}

              {q.question_type === "linear_scale" && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {Array.from(
                      { length: (q.config.max ?? 5) - (q.config.min ?? 1) + 1 },
                      (_, i) => (q.config.min ?? 1) + i,
                    ).map((val) => {
                      const active = input.number === val;
                      return (
                        <button
                          key={val}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            setAnswer(q.id, active && !q.required ? {} : { number: val })
                          }
                          className={cn(
                            "flex size-10 cursor-pointer items-center justify-center rounded-full border text-sm font-semibold transition-colors",
                            active
                              ? "border-brand-500 bg-brand-500 text-white"
                              : "border-line bg-white text-ink-700 hover:border-brand-400 hover:bg-brand-100/50",
                          )}
                        >
                          {val}
                        </button>
                      );
                    })}
                  </div>
                  {(pickBilingual(q.config.min_label, q.config.min_label_vi, lang) ||
                    pickBilingual(q.config.max_label, q.config.max_label_vi, lang)) && (
                    <div className="flex justify-between text-xs text-ink-500">
                      <span>{pickBilingual(q.config.min_label, q.config.min_label_vi, lang)}</span>
                      <span>{pickBilingual(q.config.max_label, q.config.max_label_vi, lang)}</span>
                    </div>
                  )}
                </div>
              )}

              {q.question_type === "star_rating" && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {Array.from({ length: q.config.max ?? 5 }, (_, i) => i + 1).map((val) => {
                    const filled = typeof input.number === "number" && val <= input.number;
                    const exact = input.number === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        aria-label={t("Rate {{value}} out of {{max}}", {
                          value: val,
                          max: q.config.max ?? 5,
                        })}
                        aria-pressed={exact}
                        onClick={() =>
                          setAnswer(q.id, exact && !q.required ? {} : { number: val })
                        }
                        className="cursor-pointer rounded-lg p-1.5 transition hover:bg-surface-tint"
                      >
                        <Star
                          size={28}
                          weight={filled ? "fill" : "regular"}
                          className={filled ? "text-amber-500" : "text-ink-300"}
                        />
                      </button>
                    );
                  })}
                  {typeof input.number === "number" && (
                    <span className="ml-2 text-xs font-medium text-ink-500">
                      {input.number}/{q.config.max ?? 5}
                    </span>
                  )}
                </div>
              )}

              {q.question_type === "file_upload" && (() => {
                const selectedFile = pendingFiles[q.id];
                const fileName = selectedFile?.name ?? input.file_name;
                const fileSize = selectedFile?.size ?? input.size_bytes;
                const acceptAttr = allowedAcceptAttrForQuestion(q.config);

                if (fileName) {
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-input)] border border-brand-500/40 bg-brand-100/30 px-4 py-3">
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <Paperclip size={18} className="shrink-0 text-brand-500" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-navy-900">{fileName}</p>
                          {typeof fileSize === "number" && (
                            <p className="text-xs text-ink-500">{formatFileSize(fileSize)}</p>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={submitting || uploading}
                        onClick={() => handleRemoveFile(q.id)}
                        aria-label={t("Remove file")}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-[var(--radius-input)] border border-line bg-white px-2.5 py-1 text-xs font-medium text-ink-700 transition hover:bg-surface-tint disabled:opacity-50"
                      >
                        <X size={13} weight="bold" />
                        {t("Remove file")}
                      </button>
                    </div>
                  );
                }

                return (
                  <label
                    onDragOver={(ev) => {
                      ev.preventDefault();
                      setDragOverId(q.id);
                    }}
                    onDragLeave={() => setDragOverId((prev) => (prev === q.id ? null : prev))}
                    onDrop={(ev) => {
                      ev.preventDefault();
                      setDragOverId(null);
                      const dropped = ev.dataTransfer.files?.[0] ?? null;
                      handleFileSelect(q, dropped);
                    }}
                    className={cn(
                      "flex cursor-pointer flex-col items-center justify-center rounded-[var(--radius-input)] border border-dashed px-4 py-6 text-center transition-colors",
                      dragOverId === q.id
                        ? "border-brand-500 bg-brand-100/30"
                        : "border-line bg-surface-tint hover:border-brand-400 hover:bg-brand-100/20",
                    )}
                  >
                    <input
                      type="file"
                      accept={acceptAttr}
                      disabled={submitting || uploading}
                      onChange={(ev) => {
                        const picked = ev.target.files?.[0] ?? null;
                        handleFileSelect(q, picked);
                        ev.target.value = "";
                      }}
                      className="sr-only"
                    />
                    <UploadSimple size={24} className="text-brand-500" />
                    <span className="mt-2 text-sm font-medium text-navy-900">
                      {t("Click to choose a file or drag and drop")}
                    </span>
                    <span className="mt-1 text-xs text-ink-500">
                      {t("Maximum 5 MB")} ·{" "}
                      {t("Accepted types: {{types}}", { types: acceptAttr.replace(/,/g, ", ") })}
                    </span>
                  </label>
                );
              })()}
            </div>

            {errCode && (
              <p className="mt-2.5 text-xs font-medium text-severity-high">
                {t(FEEDBACK_ANSWER_ERROR_MESSAGES[errCode])}
              </p>
            )}
          </m.div>
        );
      })}

      <div className="flex items-center justify-end pt-2">
        <Button
          type="submit"
          loading={submitting || uploading}
          iconLeft={<PaperPlaneTilt size={16} weight="bold" />}
        >
          {uploading ? t("Uploading file…") : submitting ? t("Submitting…") : t("Submit feedback")}
        </Button>
      </div>
    </form>
  );
}
