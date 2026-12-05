import { useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import {
  CheckCircle,
  DownloadSimple,
  FileXls,
  UploadSimple,
  Warning,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import {
  FEEDBACK_QUESTION_TYPES,
  parseFeedbackWorkbookSheets,
  type FeedbackXlsxErrorCode,
  type FeedbackXlsxImportMode,
  type FeedbackXlsxParseResult,
  type FeedbackXlsxValidationError,
  type FeedbackXlsxWarning,
  type RawWorkbookSheet,
} from "@etymos/shared";
import {
  downloadFeedbackXlsxTemplate,
  friendlyXlsxFileError,
  readFeedbackXlsxFile,
} from "../../lib/feedbackXlsxIO";
import { t } from "../../lib/i18n";
import { pushToast } from "../../lib/toast";
import { QUESTION_TYPE_LABELS } from "./QuestionCard";

export interface XlsxImportConfirmPayload {
  parsed: FeedbackXlsxParseResult;
  importMode: FeedbackXlsxImportMode;
  applyFormSettings: boolean;
  fileName: string;
}

interface XlsxImportModalProps {
  open: boolean;
  mode: "create" | "existing";
  existingQuestionCount?: number;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (payload: XlsxImportConfirmPayload) => Promise<void> | void;
}

function formatXlsxErrorMessage(err: FeedbackXlsxValidationError): string {
  const code: FeedbackXlsxErrorCode = err.code;
  switch (code) {
    case "missing_questions_sheet":
      return t("Workbook is missing the \"Questions\" sheet.");
    case "missing_required_headers":
      return t("Required header column is missing: {{detail}}.", { detail: err.detail ?? err.column });
    case "empty_questions_sheet":
      return t("The \"Questions\" sheet has no question rows.");
    case "too_many_questions":
      return t("Total questions exceed the 100-question limit per form.");
    case "invalid_question_type":
      return t("Unknown question_type \"{{detail}}\".", { detail: err.detail ?? "" });
    case "prompt_required":
      return t("Provide at least one prompt in prompt_en or prompt_vi.");
    case "prompt_too_long":
      return t("Question prompt exceeds the 500-character limit.");
    case "question_description_too_long":
      return t("Question description exceeds the 1,000-character limit.");
    case "options_min_two":
      return t("Choice questions need at least 2 options separated by \"|\".");
    case "options_max_fifty":
      return t("Choice questions can have at most 50 options.");
    case "options_count_mismatch":
      return t("options_en and options_vi must have the exact same number of \"|\"-separated items.");
    case "option_label_too_long":
      return t("An option label exceeds the 200-character limit.");
    case "invalid_boolean":
      return t("Expected yes/no or true/false.");
    case "invalid_scale_bounds":
      return t("linear_scale requires scale_min (0–1) and scale_max (3–10) with scale_min < scale_max.");
    case "invalid_star_max":
      return t("star_rating scale_max must be an integer between 3 and 10.");
    case "scale_label_too_long":
      return t("Scale endpoint labels cannot exceed 60 characters.");
    case "invalid_file_categories":
      return t("Unsupported file_categories value: {{detail}}.", { detail: err.detail ?? "" });
    case "invalid_audience_mode":
      return t("audience_mode must be \"all\" or \"targeted\".");
    case "invalid_audience_plans":
      return t("Unsupported plan in audience_plans: {{detail}}.", { detail: err.detail ?? "" });
    case "invalid_audience_segments":
      return t("Unsupported segment in audience_segments: {{detail}}.", { detail: err.detail ?? "" });
    case "invalid_audience_email":
      return t("Invalid email address in audience_emails: {{detail}}.", { detail: err.detail ?? "" });
    case "audience_empty_target":
      return t("Targeted audience requires at least one plan, segment, or email.");
    case "invalid_date":
      return t("Invalid date/time format. Use YYYY-MM-DD HH:mm or ISO-8601.");
    case "window_invalid":
      return t("closes_at must be later than opens_at.");
    case "title_too_long":
      return t("Form title exceeds the 200-character limit.");
    case "form_description_too_long":
      return t("Form description exceeds the 2,000-character limit.");
  }
}

function formatXlsxWarningMessage(warn: FeedbackXlsxWarning): string {
  switch (warn.code) {
    case "extra_columns_ignored":
      return t("Unrecognized columns were ignored: {{cols}}.", {
        cols: (warn.columns ?? []).join(", "),
      });
    case "blank_rows_skipped":
      return t("{{count}} blank row(s) skipped.", { count: warn.count ?? 0 });
    case "dropdown_other_ignored":
      return t("Row {{row}}: allow_other does not apply to dropdown questions and was ignored.", {
        row: warn.row ?? "",
      });
    case "fallback_title_from_filename":
      return t("Form title was empty in Form Settings, so the filename was used as the draft title.");
  }
}

export function XlsxImportModal({
  open,
  mode,
  existingQuestionCount = 0,
  busy = false,
  onClose,
  onConfirm,
}: XlsxImportModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [readingFile, setReadingFile] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [loadedWorkbook, setLoadedWorkbook] = useState<{
    fileName: string;
    rawSheets: RawWorkbookSheet[];
  } | null>(null);
  const [importMode, setImportMode] = useState<FeedbackXlsxImportMode>("append");
  const [applyFormSettings, setApplyFormSettings] = useState(mode === "create");

  useEffect(() => {
    if (!open) return;
    setDragOver(false);
    setReadingFile(false);
    setFileError(null);
    setLoadedWorkbook(null);
    setImportMode("append");
    setApplyFormSettings(mode === "create");
  }, [open, mode]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  const parsed = useMemo(() => {
    if (!loadedWorkbook) return null;
    return parseFeedbackWorkbookSheets(loadedWorkbook.rawSheets, {
      fallbackTitleFromFilename:
        mode === "create"
          ? loadedWorkbook.fileName.replace(/\.xlsx$/i, "")
          : undefined,
      existingQuestionCount: mode === "existing" ? existingQuestionCount : 0,
      importMode: mode === "existing" ? importMode : "replace",
    });
  }, [loadedWorkbook, mode, existingQuestionCount, importMode]);

  const typeCounts = useMemo(() => {
    if (!parsed) return [];
    const counts = new Map<string, number>();
    for (const q of parsed.questions) {
      counts.set(q.question_type, (counts.get(q.question_type) ?? 0) + 1);
    }
    return FEEDBACK_QUESTION_TYPES.filter((qt) => (counts.get(qt) ?? 0) > 0).map((qt) => ({
      type: qt,
      label: t(QUESTION_TYPE_LABELS[qt]),
      count: counts.get(qt) ?? 0,
    }));
  }, [parsed]);

  if (!open) return null;

  async function processFile(file: File | undefined) {
    if (!file || busy) return;
    setReadingFile(true);
    setFileError(null);
    try {
      const rawSheets = await readFeedbackXlsxFile(file);
      setLoadedWorkbook({ fileName: file.name, rawSheets });
    } catch (err) {
      setLoadedWorkbook(null);
      setFileError(friendlyXlsxFileError(err));
    } finally {
      setReadingFile(false);
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    void processFile(file);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    void processFile(e.dataTransfer.files?.[0]);
  }

  async function handleDownloadTemplate() {
    setDownloadingTemplate(true);
    try {
      await downloadFeedbackXlsxTemplate();
    } catch {
      pushToast({ kind: "error", title: t("Could not generate the .xlsx template.") });
    } finally {
      setDownloadingTemplate(false);
    }
  }

  async function handleConfirm() {
    if (!parsed || !parsed.ok || !loadedWorkbook || busy) return;
    await onConfirm({
      parsed,
      importMode: mode === "create" ? "replace" : importMode,
      applyFormSettings: mode === "create" ? true : applyFormSettings,
      fileName: loadedWorkbook.fileName,
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={
        mode === "create" ? t("Create form from .xlsx") : t("Import questions from .xlsx")
      }
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-card border border-border bg-surface shadow-modal">
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-accent/10 text-accent">
              <FileXls size={20} weight="bold" />
            </div>
            <div>
              <h2 className="text-body font-semibold text-fg">
                {mode === "create"
                  ? t("Create form from .xlsx spreadsheet")
                  : t("Import questions from .xlsx spreadsheet")}
              </h2>
              <p className="mt-0.5 text-caption text-fg-muted">
                {t("Upload a filled Etymos feedback .xlsx workbook to parse and validate questions automatically.")}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label={t("Close")}
            className="cursor-pointer rounded-control p-1.5 text-fg-muted transition hover:bg-surface-raised hover:text-fg disabled:opacity-50"
          >
            <X size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-border bg-surface-raised px-3.5 py-2.5">
            <span className="text-caption text-fg-muted">
              {t("Need the pre-defined column format and examples?")}
            </span>
            <button
              type="button"
              disabled={downloadingTemplate}
              onClick={handleDownloadTemplate}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-control border border-border bg-surface px-3 py-1.5 text-caption font-semibold text-fg transition hover:bg-surface-raised disabled:opacity-60"
            >
              <DownloadSimple size={15} weight="bold" />
              {t("Download .xlsx template")}
            </button>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            onClick={() => inputRef.current?.click()}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-card border-2 border-dashed px-6 py-7 text-center transition ${
              dragOver
                ? "border-accent bg-accent/5"
                : "border-border bg-surface-raised/40 hover:border-accent/60"
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={handleFileChange}
              className="hidden"
            />
            <UploadSimple size={28} className="text-accent" />
            <p className="mt-2 text-caption font-semibold text-fg">
              {readingFile
                ? t("Reading spreadsheet…")
                : loadedWorkbook
                  ? loadedWorkbook.fileName
                  : t("Click to choose an .xlsx file or drag and drop")}
            </p>
            <p className="mt-1 text-[11px] text-fg-muted">
              {t("Excel (.xlsx) up to 5 MB · max 100 questions")}
            </p>
          </div>

          {fileError && (
            <div className="flex items-start gap-2.5 rounded-control border border-destructive/40 bg-destructive-bg px-3.5 py-2.5 text-caption text-destructive">
              <WarningCircle size={18} weight="fill" className="mt-0.5 shrink-0" />
              <span>{fileError}</span>
            </div>
          )}

          {mode === "existing" && (
            <div className="space-y-2.5 rounded-card border border-border bg-surface-raised/40 p-3.5">
              <p className="text-caption font-semibold text-fg">{t("Import mode")}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                <label
                  className={`flex cursor-pointer items-start gap-2.5 rounded-control border p-3 transition ${
                    importMode === "append"
                      ? "border-accent bg-surface"
                      : "border-border bg-surface/70 hover:bg-surface"
                  }`}
                >
                  <input
                    type="radio"
                    name="xlsx-import-mode"
                    checked={importMode === "append"}
                    onChange={() => setImportMode("append")}
                    className="mt-0.5 accent-accent"
                  />
                  <div>
                    <div className="text-caption font-semibold text-fg">
                      {t("Append to existing questions")}
                    </div>
                    <div className="mt-0.5 text-[11px] text-fg-muted">
                      {t("Keep your current {{count}} question(s) and add imported ones after them.", {
                        count: existingQuestionCount,
                      })}
                    </div>
                  </div>
                </label>

                <label
                  className={`flex cursor-pointer items-start gap-2.5 rounded-control border p-3 transition ${
                    importMode === "replace"
                      ? "border-accent bg-surface"
                      : "border-border bg-surface/70 hover:bg-surface"
                  }`}
                >
                  <input
                    type="radio"
                    name="xlsx-import-mode"
                    checked={importMode === "replace"}
                    onChange={() => setImportMode("replace")}
                    className="mt-0.5 accent-accent"
                  />
                  <div>
                    <div className="text-caption font-semibold text-fg">
                      {t("Replace all existing questions")}
                    </div>
                    <div className="mt-0.5 text-[11px] text-fg-muted">
                      {t("Replace draft questions with this spreadsheet. Past submissions remain intact.")}
                    </div>
                  </div>
                </label>
              </div>

              <label
                className={`flex items-center gap-2 pt-1 text-caption ${
                  parsed && !parsed.hasFormSettings
                    ? "cursor-not-allowed text-fg-muted/60"
                    : "cursor-pointer text-fg"
                }`}
              >
                <input
                  type="checkbox"
                  disabled={!parsed || !parsed.hasFormSettings}
                  checked={applyFormSettings}
                  onChange={(e) => setApplyFormSettings(e.target.checked)}
                  className="accent-accent"
                />
                <span>{t("Apply Form Settings (title, schedule, response limit, audience) from spreadsheet")}</span>
              </label>
            </div>
          )}

          {parsed && parsed.warnings.length > 0 && (
            <div className="space-y-1.5 rounded-control border border-amber-300/70 bg-amber-50 px-3.5 py-2.5 text-caption text-amber-900">
              <div className="flex items-center gap-1.5 font-semibold">
                <Warning size={16} weight="fill" />
                {t("Import notices")}
              </div>
              <ul className="list-disc space-y-0.5 pl-5 text-[12px]">
                {parsed.warnings.map((w, idx) => (
                  <li key={`${w.code}-${idx}`}>{formatXlsxWarningMessage(w)}</li>
                ))}
              </ul>
            </div>
          )}

          {parsed && parsed.errors.length > 0 && (
            <div className="space-y-2 rounded-control border border-destructive/40 bg-destructive-bg px-3.5 py-3 text-caption text-destructive">
              <div className="flex items-center gap-1.5 font-semibold">
                <WarningCircle size={17} weight="fill" />
                {t("Found {{count}} error(s) in spreadsheet", { count: parsed.errors.length })}
              </div>
              <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1 text-[12px]">
                {parsed.errors.map((err, idx) => (
                  <li
                    key={`${err.sheet}-${err.row}-${err.column}-${idx}`}
                    className="rounded border border-destructive/20 bg-white/80 px-2.5 py-1.5 text-fg"
                  >
                    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] font-semibold text-destructive">
                      <span>{err.sheet}</span>
                      {err.row > 0 && (
                        <>
                          <span>·</span>
                          <span>{t("Row {{row}}", { row: err.row })}</span>
                        </>
                      )}
                      {err.column && (
                        <>
                          <span>·</span>
                          <span>{err.column}</span>
                        </>
                      )}
                    </div>
                    <p className="mt-0.5 text-fg">{formatXlsxErrorMessage(err)}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {parsed && parsed.ok && (
            <div className="space-y-3 rounded-card border border-emerald-200 bg-emerald-50/70 p-4 text-caption">
              <div className="flex items-center gap-2 font-semibold text-emerald-900">
                <CheckCircle size={18} weight="fill" className="text-emerald-600" />
                {t("Ready to import {{count}} question(s)", { count: parsed.questions.length })}
              </div>

              {parsed.hasFormSettings && (
                <div className="rounded-control border border-emerald-200/80 bg-white/90 px-3 py-2 text-[12px] text-fg">
                  <div className="font-semibold text-fg">
                    {parsed.formSettings.title || parsed.formSettings.title_vi || t("Untitled form")}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-2 text-fg-muted">
                    {parsed.formSettings.allow_multiple_submissions !== undefined && (
                      <span>
                        {parsed.formSettings.allow_multiple_submissions
                          ? t("Multiple responses allowed")
                          : t("1 response / user")}
                      </span>
                    )}
                    {parsed.formSettings.audience_mode && (
                      <span>
                        ·{" "}
                        {parsed.formSettings.audience_mode === "targeted"
                          ? t("Targeted audience")
                          : t("All signed-in users")}
                      </span>
                    )}
                    {(parsed.formSettings.opens_at || parsed.formSettings.closes_at) && (
                      <span>· {t("Schedule window configured")}</span>
                    )}
                  </div>
                </div>
              )}

              {typeCounts.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {typeCounts.map((item) => (
                    <span
                      key={item.type}
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-emerald-900"
                    >
                      {item.label}: <span className="font-mono font-semibold">{item.count}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-border px-5 py-3.5">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="cursor-pointer rounded-control border border-border bg-surface px-3.5 py-2 text-caption font-semibold text-fg transition hover:bg-surface-raised disabled:opacity-60"
          >
            {t("Cancel")}
          </button>
          <button
            type="button"
            disabled={!parsed?.ok || busy}
            onClick={handleConfirm}
            className="cursor-pointer rounded-control bg-accent px-4 py-2 text-caption font-semibold text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy
              ? t("Importing…")
              : mode === "create"
                ? t("Create form from spreadsheet")
                : t("Apply to draft")}
          </button>
        </div>
      </div>
    </div>
  );
}
