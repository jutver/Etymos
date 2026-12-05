/**
 * Pure multi-sheet `.xlsx` template builder, existing-form exporter, parser, and
 * validator for Feedback Forms (feature 013-multi-feedback-xlsx).
 *
 * Kept dependency-free in `@etymos/shared` so `apps/web` never pulls OOXML
 * browser codecs (`read-excel-file` / `write-excel-file`), which stay isolated
 * inside `apps/admin`.
 */

import {
  FEEDBACK_FILE_CATEGORIES,
  FEEDBACK_FILE_MAX_BYTES,
  FEEDBACK_MAX_QUESTIONS,
  FEEDBACK_PLAN_TARGETS,
  FEEDBACK_QUESTION_TYPES,
  FEEDBACK_SEGMENT_TARGETS,
  FORM_DESC_MAX_LENGTH,
  FORM_TITLE_MAX_LENGTH,
  OPTION_LABEL_MAX_LENGTH,
  PARAGRAPH_MAX_LENGTH,
  QUESTION_DESC_MAX_LENGTH,
  QUESTION_PROMPT_MAX_LENGTH,
  SCALE_LABEL_MAX_LENGTH,
  SHORT_ANSWER_MAX_LENGTH,
  makeOptionId,
  type AdminFeedbackQuestion,
  type FeedbackAudienceMode,
  type FeedbackAudienceRule,
  type FeedbackFileCategory,
  type FeedbackFormConfig,
  type FeedbackOption,
  type FeedbackPlanTarget,
  type FeedbackQuestionConfig,
  type FeedbackQuestionType,
  type FeedbackSegmentTarget,
} from "./feedback";

export const FEEDBACK_XLSX_MAX_BYTES = 5 * 1024 * 1024; // 5 MB

export const FEEDBACK_XLSX_SHEET_SETTINGS = "Form Settings";
export const FEEDBACK_XLSX_SHEET_QUESTIONS = "Questions";
export const FEEDBACK_XLSX_SHEET_GUIDE = "Instructions & Examples";

export const FEEDBACK_XLSX_SETTING_KEYS = [
  "title_en",
  "title_vi",
  "description_en",
  "description_vi",
  "opens_at",
  "closes_at",
  "allow_multiple_submissions",
  "audience_mode",
  "audience_plans",
  "audience_segments",
  "audience_emails",
] as const;

export const FEEDBACK_XLSX_QUESTION_COLUMNS = [
  "question_type",
  "required",
  "prompt_en",
  "prompt_vi",
  "description_en",
  "description_vi",
  "options_en",
  "options_vi",
  "allow_other",
  "scale_min",
  "scale_max",
  "scale_min_label_en",
  "scale_min_label_vi",
  "scale_max_label_en",
  "scale_max_label_vi",
  "file_categories",
  "audience_mode",
  "audience_plans",
  "audience_segments",
  "audience_emails",
] as const;

export type RawWorkbookCell = string | number | boolean | Date | null | undefined;

export interface RawWorkbookSheet {
  name: string;
  rows: RawWorkbookCell[][];
}

export interface WorkbookCellSpec {
  value: string | number | boolean | Date | null;
  fontWeight?: "bold";
  backgroundColor?: string;
  textColor?: string;
  wrap?: boolean;
  width?: number;
}

export interface WorkbookSheetSpec {
  sheet: string;
  columns?: { width?: number }[];
  rows: WorkbookCellSpec[][];
}

export type FeedbackXlsxImportMode = "append" | "replace";

export interface FeedbackXlsxFormSettings {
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
}

export type FeedbackXlsxErrorCode =
  | "missing_questions_sheet"
  | "missing_required_headers"
  | "empty_questions_sheet"
  | "too_many_questions"
  | "invalid_question_type"
  | "prompt_required"
  | "prompt_too_long"
  | "question_description_too_long"
  | "options_min_two"
  | "options_max_fifty"
  | "options_count_mismatch"
  | "option_label_too_long"
  | "invalid_boolean"
  | "invalid_scale_bounds"
  | "invalid_star_max"
  | "scale_label_too_long"
  | "invalid_file_categories"
  | "invalid_audience_mode"
  | "invalid_audience_plans"
  | "invalid_audience_segments"
  | "invalid_audience_email"
  | "audience_empty_target"
  | "invalid_date"
  | "window_invalid"
  | "title_too_long"
  | "form_description_too_long";

export interface FeedbackXlsxValidationError {
  sheet: string;
  row: number;
  column: string;
  code: FeedbackXlsxErrorCode;
  detail?: string;
}

export interface FeedbackXlsxWarning {
  code:
    | "extra_columns_ignored"
    | "blank_rows_skipped"
    | "dropdown_other_ignored"
    | "fallback_title_from_filename";
  count?: number;
  columns?: string[];
  row?: number;
}

export interface FeedbackXlsxParseResult {
  ok: boolean;
  hasFormSettings: boolean;
  formSettings: FeedbackXlsxFormSettings;
  questions: AdminFeedbackQuestion[];
  errors: FeedbackXlsxValidationError[];
  warnings: FeedbackXlsxWarning[];
}

const KNOWN_QUESTION_TYPES = new Set<string>(FEEDBACK_QUESTION_TYPES);
const KNOWN_PLANS = new Set<string>(FEEDBACK_PLAN_TARGETS);
const KNOWN_SEGMENTS = new Set<string>(FEEDBACK_SEGMENT_TARGETS);
const KNOWN_FILE_CATS = new Set<string>(FEEDBACK_FILE_CATEGORIES);
const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const SETTING_NOTES: Record<(typeof FEEDBACK_XLSX_SETTING_KEYS)[number], string> = {
  title_en: "English form title (max 200 chars). Required in EN or VI when applying Form Settings.",
  title_vi: "Vietnamese form title (max 200 chars).",
  description_en: "Optional English intro description (max 2,000 chars).",
  description_vi: "Optional Vietnamese intro description (max 2,000 chars).",
  opens_at: "Optional open date/time (YYYY-MM-DD HH:mm or ISO-8601). Blank = immediate.",
  closes_at: "Optional close date/time (must be after opens_at). Blank = no end date.",
  allow_multiple_submissions: "yes/no (default: yes). Set 'no' to limit to 1 response per user.",
  audience_mode: "all | targeted (default: all).",
  audience_plans: "Comma-separated: free, student, professional.",
  audience_segments: "Comma-separated: purchased_pack, spent_pack, paying_customer, non_paying.",
  audience_emails: "Comma-separated account emails (optional).",
};

const QUESTION_COL_WIDTHS: Record<(typeof FEEDBACK_XLSX_QUESTION_COLUMNS)[number], number> = {
  question_type: 18,
  required: 10,
  prompt_en: 36,
  prompt_vi: 36,
  description_en: 28,
  description_vi: 28,
  options_en: 34,
  options_vi: 34,
  allow_other: 12,
  scale_min: 10,
  scale_max: 10,
  scale_min_label_en: 20,
  scale_min_label_vi: 20,
  scale_max_label_en: 20,
  scale_max_label_vi: 20,
  file_categories: 26,
  audience_mode: 15,
  audience_plans: 22,
  audience_segments: 30,
  audience_emails: 28,
};

function makeQuestionUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `00000000-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, "0")}`;
}

function headerCell(value: string): WorkbookCellSpec {
  return {
    value,
    fontWeight: "bold",
    backgroundColor: "#E8EEF8",
    textColor: "#0F172A",
    wrap: true,
  };
}

function textCell(value: string | number | null, wrap = true): WorkbookCellSpec {
  return { value: value ?? "", wrap };
}

function formatIsoLocal(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function buildSettingsSheet(
  values: Partial<Record<(typeof FEEDBACK_XLSX_SETTING_KEYS)[number], string>>,
): WorkbookSheetSpec {
  const rows: WorkbookCellSpec[][] = [
    [headerCell("Setting"), headerCell("Value"), headerCell("Notes")],
    ...FEEDBACK_XLSX_SETTING_KEYS.map((key) => [
      { value: key, fontWeight: "bold" as const, wrap: false },
      textCell(values[key] ?? "", true),
      textCell(SETTING_NOTES[key], true),
    ]),
  ];
  return {
    sheet: FEEDBACK_XLSX_SHEET_SETTINGS,
    columns: [{ width: 28 }, { width: 42 }, { width: 58 }],
    rows,
  };
}

function questionToRowCells(q: AdminFeedbackQuestion): WorkbookCellSpec[] {
  const opts = q.config.options ?? [];
  const optionsEn = opts.map((o) => o.label ?? "").join(" | ");
  const optionsVi = opts.map((o) => o.label_vi ?? "").join(" | ");
  const allowOther =
    q.question_type === "multiple_choice" || q.question_type === "checkboxes"
      ? q.config.allow_other
        ? "yes"
        : "no"
      : "";
  const scaleMin = q.question_type === "linear_scale" ? String(q.config.min ?? 1) : "";
  const scaleMax =
    q.question_type === "linear_scale" || q.question_type === "star_rating"
      ? String(q.config.max ?? 5)
      : "";
  const fileCats =
    q.question_type === "file_upload" ? (q.config.allowed_categories ?? []).join(", ") : "";

  const vals: Record<(typeof FEEDBACK_XLSX_QUESTION_COLUMNS)[number], string> = {
    question_type: q.question_type,
    required: q.required ? "yes" : "no",
    prompt_en: q.prompt ?? "",
    prompt_vi: q.prompt_vi ?? "",
    description_en: q.description ?? "",
    description_vi: q.description_vi ?? "",
    options_en: opts.some((o) => (o.label ?? "").length > 0) ? optionsEn : "",
    options_vi: opts.some((o) => (o.label_vi ?? "").length > 0) ? optionsVi : "",
    allow_other: allowOther,
    scale_min: scaleMin,
    scale_max: scaleMax,
    scale_min_label_en: q.question_type === "linear_scale" ? q.config.min_label ?? "" : "",
    scale_min_label_vi: q.question_type === "linear_scale" ? q.config.min_label_vi ?? "" : "",
    scale_max_label_en: q.question_type === "linear_scale" ? q.config.max_label ?? "" : "",
    scale_max_label_vi: q.question_type === "linear_scale" ? q.config.max_label_vi ?? "" : "",
    file_categories: fileCats,
    audience_mode: q.audience_mode,
    audience_plans: (q.audience_plans ?? []).join(", "),
    audience_segments: (q.audience_segments ?? []).join(", "),
    audience_emails: (q.audience_emails ?? []).join(", "),
  };

  return FEEDBACK_XLSX_QUESTION_COLUMNS.map((col) => textCell(vals[col], true));
}

function buildQuestionsSheet(questions: AdminFeedbackQuestion[]): WorkbookSheetSpec {
  const rows: WorkbookCellSpec[][] = [
    FEEDBACK_XLSX_QUESTION_COLUMNS.map((col) => headerCell(col)),
    ...questions.map((q) => questionToRowCells(q)),
  ];
  return {
    sheet: FEEDBACK_XLSX_SHEET_QUESTIONS,
    columns: FEEDBACK_XLSX_QUESTION_COLUMNS.map((col) => ({ width: QUESTION_COL_WIDTHS[col] })),
    rows,
  };
}

function buildGuideSheet(): WorkbookSheetSpec {
  const exampleQuestions: AdminFeedbackQuestion[] = [
    {
      id: "ex-1",
      question_type: "short_answer",
      prompt: "What role best describes you?",
      prompt_vi: "Vai trò nào mô tả đúng nhất về bạn?",
      description: "Optional one-line role (max 300 chars).",
      description_vi: "Tối đa 300 ký tự.",
      required: false,
      sort_order: 0,
      config: { max_length: SHORT_ANSWER_MAX_LENGTH },
      audience_mode: "all",
      audience_plans: [],
      audience_segments: [],
      audience_emails: [],
    },
    {
      id: "ex-2",
      question_type: "paragraph",
      prompt: "What should we improve next on Etymos?",
      prompt_vi: "Bạn muốn Etymos cải thiện điều gì tiếp theo?",
      description: "Share specific details or workflows.",
      description_vi: "Chia sẻ chi tiết trải nghiệm của bạn.",
      required: false,
      sort_order: 1,
      config: { max_length: PARAGRAPH_MAX_LENGTH },
      audience_mode: "all",
      audience_plans: [],
      audience_segments: [],
      audience_emails: [],
    },
    {
      id: "ex-3",
      question_type: "multiple_choice",
      prompt: "Which feature do you use most often?",
      prompt_vi: "Bạn sử dụng tính năng nào thường xuyên nhất?",
      description: "",
      description_vi: "",
      required: true,
      sort_order: 2,
      config: {
        options: [
          { id: "o1", label: "Similarity check", label_vi: "Kiểm tra đạo văn" },
          { id: "o2", label: "AI detection", label_vi: "Phát hiện AI" },
          { id: "o3", label: "Citation export", label_vi: "Xuất trích dẫn" },
        ],
        allow_other: true,
      },
      audience_mode: "all",
      audience_plans: [],
      audience_segments: [],
      audience_emails: [],
    },
    {
      id: "ex-4",
      question_type: "checkboxes",
      prompt: "Which document formats do you upload regularly?",
      prompt_vi: "Bạn thường tải lên định dạng tài liệu nào?",
      description: "Select all that apply.",
      description_vi: "Chọn tất cả các mục phù hợp.",
      required: false,
      sort_order: 3,
      config: {
        options: [
          { id: "o1", label: "PDF papers", label_vi: "Tài liệu PDF" },
          { id: "o2", label: "Word (.docx)", label_vi: "Tài liệu Word (.docx)" },
          { id: "o3", label: "Plain text", label_vi: "Văn bản thuần" },
        ],
        allow_other: false,
      },
      audience_mode: "targeted",
      audience_plans: ["student", "professional"],
      audience_segments: [],
      audience_emails: [],
    },
    {
      id: "ex-5",
      question_type: "dropdown",
      prompt: "How often do you check documents?",
      prompt_vi: "Bạn kiểm tra tài liệu với tần suất nào?",
      description: "",
      description_vi: "",
      required: true,
      sort_order: 4,
      config: {
        options: [
          { id: "o1", label: "Daily", label_vi: "Hằng ngày" },
          { id: "o2", label: "Weekly", label_vi: "Hằng tuần" },
          { id: "o3", label: "Monthly", label_vi: "Hằng tháng" },
        ],
        allow_other: false,
      },
      audience_mode: "all",
      audience_plans: [],
      audience_segments: [],
      audience_emails: [],
    },
    {
      id: "ex-6",
      question_type: "linear_scale",
      prompt: "How clear was the similarity report layout?",
      prompt_vi: "Bố cục báo cáo trùng lặp có dễ hiểu không?",
      description: "",
      description_vi: "",
      required: true,
      sort_order: 5,
      config: {
        min: 1,
        max: 5,
        min_label: "Very unclear",
        min_label_vi: "Rất khó hiểu",
        max_label: "Very clear",
        max_label_vi: "Rất rõ ràng",
      },
      audience_mode: "all",
      audience_plans: [],
      audience_segments: [],
      audience_emails: [],
    },
    {
      id: "ex-7",
      question_type: "star_rating",
      prompt: "Rate your overall satisfaction",
      prompt_vi: "Đánh giá mức độ hài lòng tổng thể",
      description: "",
      description_vi: "",
      required: true,
      sort_order: 6,
      config: { max: 5 },
      audience_mode: "all",
      audience_plans: [],
      audience_segments: [],
      audience_emails: [],
    },
    {
      id: "ex-8",
      question_type: "file_upload",
      prompt: "Attach a screenshot or sample PDF (max 5 MB)",
      prompt_vi: "Đính kèm ảnh chụp màn hình hoặc tệp PDF (tối đa 5 MB)",
      description: "Optional file attachment.",
      description_vi: "Tệp đính kèm không bắt buộc.",
      required: false,
      sort_order: 7,
      config: { max_size_bytes: FEEDBACK_FILE_MAX_BYTES, allowed_categories: ["image", "pdf"] },
      audience_mode: "targeted",
      audience_plans: [],
      audience_segments: ["paying_customer"],
      audience_emails: [],
    },
  ];

  const rows: WorkbookCellSpec[][] = [
    [headerCell("Etymos Feedback Import Guide"), headerCell("Rules & Allowed Values")],
    [
      textCell("How to use this template"),
      textCell(
        "1. (Optional) Fill values on 'Form Settings'.  2. Add rows on 'Questions' (Row 1 headers must remain).  3. Upload the .xlsx file in Admin > Feedback.",
      ),
    ],
    [
      textCell("question_type"),
      textCell("short_answer, paragraph, multiple_choice, checkboxes, dropdown, linear_scale, star_rating, file_upload"),
    ],
    [
      textCell("options_en / options_vi"),
      textCell("Separate choices with pipe '|' (e.g. Option A | Option B). Leave EN or VI blank to fall back to the other language."),
    ],
    [textCell("required / allow_other / allow_multiple_submissions"), textCell("yes, no, true, false, 1, or 0")],
    [textCell("scale_min / scale_max"), textCell("linear_scale: min 0 or 1, max 2..10 (min < max). star_rating: scale_max 3..10.")],
    [textCell("file_categories"), textCell("Comma-separated subset of: image, pdf, document, spreadsheet, text (blank = all safe types, 5 MB max).")],
    [
      textCell("audience_mode & targets"),
      textCell("audience_mode: 'all' or 'targeted'. Plans: free, student, professional. Segments: purchased_pack, spent_pack, paying_customer, non_paying."),
    ],
    [textCell("Dates (opens_at / closes_at)"), textCell("Use Excel Date/Time cells, YYYY-MM-DD HH:mm, or ISO-8601 (e.g. 2026-12-10 09:00).")],
    [],
    [headerCell("Worked Example Rows (Copy into 'Questions' sheet to try)"), ...Array.from({ length: 19 }, () => headerCell(""))],
    FEEDBACK_XLSX_QUESTION_COLUMNS.map((col) => headerCell(col)),
    ...exampleQuestions.map((q) => questionToRowCells(q)),
  ];

  return {
    sheet: FEEDBACK_XLSX_SHEET_GUIDE,
    columns: FEEDBACK_XLSX_QUESTION_COLUMNS.map((col, idx) => ({
      width: idx === 0 ? 34 : idx === 1 ? 64 : QUESTION_COL_WIDTHS[col],
    })),
    rows,
  };
}

/** Build the blank multi-sheet `.xlsx` template workbook ready for download. */
export function buildFeedbackTemplateWorkbookData(): WorkbookSheetSpec[] {
  return [
    buildSettingsSheet({
      allow_multiple_submissions: "yes",
      audience_mode: "all",
    }),
    buildQuestionsSheet([]),
    buildGuideSheet(),
  ];
}

/** Build a populated multi-sheet `.xlsx` workbook matching the template for round-trip export. */
export function buildFeedbackFormWorkbookData(
  form: Pick<
    FeedbackFormConfig,
    | "title"
    | "title_vi"
    | "description"
    | "description_vi"
    | "opens_at"
    | "closes_at"
    | "allow_multiple_submissions"
    | "audience_mode"
    | "audience_plans"
    | "audience_segments"
    | "audience_emails"
  >,
  questions: AdminFeedbackQuestion[],
): WorkbookSheetSpec[] {
  const settingsSheet = buildSettingsSheet({
    title_en: form.title ?? "",
    title_vi: form.title_vi ?? "",
    description_en: form.description ?? "",
    description_vi: form.description_vi ?? "",
    opens_at: formatIsoLocal(form.opens_at),
    closes_at: formatIsoLocal(form.closes_at),
    allow_multiple_submissions: form.allow_multiple_submissions ? "yes" : "no",
    audience_mode: form.audience_mode ?? "all",
    audience_plans: (form.audience_plans ?? []).join(", "),
    audience_segments: (form.audience_segments ?? []).join(", "),
    audience_emails: (form.audience_emails ?? []).join(", "),
  });
  return [settingsSheet, buildQuestionsSheet(questions), buildGuideSheet()];
}

function cellToString(cell: RawWorkbookCell): string {
  if (cell === null || cell === undefined) return "";
  if (cell instanceof Date) {
    return Number.isNaN(cell.getTime()) ? "" : cell.toISOString();
  }
  return String(cell).trim();
}

function parseBoolCell(
  cell: RawWorkbookCell,
  defaultVal: boolean,
): { ok: true; value: boolean; provided: boolean } | { ok: false } {
  if (typeof cell === "boolean") return { ok: true, value: cell, provided: true };
  if (typeof cell === "number") {
    if (cell === 1) return { ok: true, value: true, provided: true };
    if (cell === 0) return { ok: true, value: false, provided: true };
    return { ok: false };
  }
  const raw = cellToString(cell).toLowerCase();
  if (!raw) return { ok: true, value: defaultVal, provided: false };
  if (raw === "yes" || raw === "true" || raw === "1" || raw === "y") {
    return { ok: true, value: true, provided: true };
  }
  if (raw === "no" || raw === "false" || raw === "0" || raw === "n") {
    return { ok: true, value: false, provided: true };
  }
  return { ok: false };
}

function parseIntCell(cell: RawWorkbookCell): { provided: boolean; value: number | null } {
  if (cell === null || cell === undefined) return { provided: false, value: null };
  if (typeof cell === "number") {
    return Number.isInteger(cell) ? { provided: true, value: cell } : { provided: true, value: Number.NaN };
  }
  const raw = cellToString(cell);
  if (!raw) return { provided: false, value: null };
  if (!/^-?\d+$/.test(raw)) return { provided: true, value: Number.NaN };
  return { provided: true, value: Number.parseInt(raw, 10) };
}

function parseDateCell(cell: RawWorkbookCell): { provided: boolean; iso: string | null } {
  if (cell === null || cell === undefined) return { provided: false, iso: null };
  if (cell instanceof Date) {
    return Number.isNaN(cell.getTime())
      ? { provided: true, iso: null }
      : { provided: true, iso: cell.toISOString() };
  }
  const raw = cellToString(cell);
  if (!raw) return { provided: false, iso: null };
  // Interpret `YYYY-MM-DD HH:mm` cleanly in local timezone, or ISO-8601 directly.
  const localMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(raw);
  if (localMatch && !raw.endsWith("Z") && !/[+-]\d{2}:?\d{2}$/.test(raw)) {
    const [, y, m, d, hh = "00", mm = "00", ss = "00"] = localMatch;
    const dt = new Date(
      Number(y),
      Number(m) - 1,
      Number(d),
      Number(hh),
      Number(mm),
      Number(ss),
    );
    if (
      Number.isNaN(dt.getTime()) ||
      dt.getFullYear() !== Number(y) ||
      dt.getMonth() !== Number(m) - 1 ||
      dt.getDate() !== Number(d)
    ) {
      return { provided: true, iso: null };
    }
    return { provided: true, iso: dt.toISOString() };
  }
  const ms = Date.parse(raw);
  return Number.isFinite(ms)
    ? { provided: true, iso: new Date(ms).toISOString() }
    : { provided: true, iso: null };
}

function splitCommaList(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseAudienceFromCells(
  sheet: string,
  rowNum: number,
  modeRaw: string,
  plansRaw: string,
  segmentsRaw: string,
  emailsRaw: string,
  errors: FeedbackXlsxValidationError[],
): FeedbackAudienceRule {
  const modeLower = modeRaw.toLowerCase();
  let mode: FeedbackAudienceMode = "all";
  if (modeLower) {
    if (modeLower !== "all" && modeLower !== "targeted") {
      errors.push({
        sheet,
        row: rowNum,
        column: "audience_mode",
        code: "invalid_audience_mode",
        detail: modeRaw,
      });
    } else {
      mode = modeLower;
    }
  }

  const plans: FeedbackPlanTarget[] = [];
  const invalidPlans: string[] = [];
  for (const token of splitCommaList(plansRaw)) {
    const lower = token.toLowerCase();
    if (!KNOWN_PLANS.has(lower)) invalidPlans.push(token);
    else if (!plans.includes(lower as FeedbackPlanTarget)) plans.push(lower as FeedbackPlanTarget);
  }
  if (invalidPlans.length > 0) {
    errors.push({
      sheet,
      row: rowNum,
      column: "audience_plans",
      code: "invalid_audience_plans",
      detail: invalidPlans.join(", "),
    });
  }

  const segments: FeedbackSegmentTarget[] = [];
  const invalidSegments: string[] = [];
  for (const token of splitCommaList(segmentsRaw)) {
    const lower = token.toLowerCase();
    if (!KNOWN_SEGMENTS.has(lower)) invalidSegments.push(token);
    else if (!segments.includes(lower as FeedbackSegmentTarget)) {
      segments.push(lower as FeedbackSegmentTarget);
    }
  }
  if (invalidSegments.length > 0) {
    errors.push({
      sheet,
      row: rowNum,
      column: "audience_segments",
      code: "invalid_audience_segments",
      detail: invalidSegments.join(", "),
    });
  }

  const emails: string[] = [];
  const invalidEmails: string[] = [];
  for (const token of splitCommaList(emailsRaw)) {
    const lower = token.toLowerCase();
    if (!SIMPLE_EMAIL_RE.test(lower)) invalidEmails.push(token);
    else if (!emails.includes(lower)) emails.push(lower);
  }
  if (invalidEmails.length > 0) {
    errors.push({
      sheet,
      row: rowNum,
      column: "audience_emails",
      code: "invalid_audience_email",
      detail: invalidEmails.join(", "),
    });
  }

  if (mode === "all") {
    return {
      audience_mode: "all",
      audience_plans: [],
      audience_segments: [],
      audience_emails: [],
    };
  }

  if (plans.length === 0 && segments.length === 0 && emails.length === 0) {
    errors.push({
      sheet,
      row: rowNum,
      column: "audience_mode",
      code: "audience_empty_target",
    });
  }

  return {
    audience_mode: "targeted",
    audience_plans: plans,
    audience_segments: segments,
    audience_emails: emails,
  };
}

/**
 * Parse and validate an `.xlsx` workbook's sheets in a single non-mutating pass.
 */
export function parseFeedbackWorkbookSheets(
  sheets: RawWorkbookSheet[],
  options?: {
    fallbackTitleFromFilename?: string;
    existingQuestionCount?: number;
    importMode?: FeedbackXlsxImportMode;
  },
): FeedbackXlsxParseResult {
  const errors: FeedbackXlsxValidationError[] = [];
  const warnings: FeedbackXlsxWarning[] = [];
  const formSettings: FeedbackXlsxFormSettings = {};
  let hasFormSettings = false;

  const findSheet = (target: string) =>
    sheets.find((s) => s.name.trim().toLowerCase() === target.toLowerCase());

  // 1. Parse optional Form Settings sheet
  const settingsSheet = findSheet(FEEDBACK_XLSX_SHEET_SETTINGS);
  if (settingsSheet && settingsSheet.rows.length > 0) {
    const settingRowMap = new Map<string, { rowNum: number; cell: RawWorkbookCell }>();
    for (let i = 0; i < settingsSheet.rows.length; i++) {
      const row = settingsSheet.rows[i] ?? [];
      const key = cellToString(row[0]).toLowerCase();
      if (!key || (i === 0 && key === "setting")) continue;
      settingRowMap.set(key, { rowNum: i + 1, cell: row[1] });
    }

    const titleEnEntry = settingRowMap.get("title_en");
    const titleViEntry = settingRowMap.get("title_vi");
    const descEnEntry = settingRowMap.get("description_en");
    const descViEntry = settingRowMap.get("description_vi");
    const opensEntry = settingRowMap.get("opens_at");
    const closesEntry = settingRowMap.get("closes_at");
    const multiEntry = settingRowMap.get("allow_multiple_submissions");
    const audModeEntry = settingRowMap.get("audience_mode");
    const audPlansEntry = settingRowMap.get("audience_plans");
    const audSegEntry = settingRowMap.get("audience_segments");
    const audEmailEntry = settingRowMap.get("audience_emails");

    const titleEn = cellToString(titleEnEntry?.cell);
    const titleVi = cellToString(titleViEntry?.cell);
    const descEn = cellToString(descEnEntry?.cell);
    const descVi = cellToString(descViEntry?.cell);

    if (titleEn.length > FORM_TITLE_MAX_LENGTH) {
      errors.push({
        sheet: settingsSheet.name,
        row: titleEnEntry?.rowNum ?? 2,
        column: "title_en",
        code: "title_too_long",
      });
    }
    if (titleVi.length > FORM_TITLE_MAX_LENGTH) {
      errors.push({
        sheet: settingsSheet.name,
        row: titleViEntry?.rowNum ?? 3,
        column: "title_vi",
        code: "title_too_long",
      });
    }
    if (descEn.length > FORM_DESC_MAX_LENGTH) {
      errors.push({
        sheet: settingsSheet.name,
        row: descEnEntry?.rowNum ?? 4,
        column: "description_en",
        code: "form_description_too_long",
      });
    }
    if (descVi.length > FORM_DESC_MAX_LENGTH) {
      errors.push({
        sheet: settingsSheet.name,
        row: descViEntry?.rowNum ?? 5,
        column: "description_vi",
        code: "form_description_too_long",
      });
    }

    if (titleEn) formSettings.title = titleEn;
    if (titleVi) formSettings.title_vi = titleVi;
    if (descEn) formSettings.description = descEn;
    if (descVi) formSettings.description_vi = descVi;

    const opensParsed = parseDateCell(opensEntry?.cell);
    if (opensParsed.provided && !opensParsed.iso) {
      errors.push({
        sheet: settingsSheet.name,
        row: opensEntry?.rowNum ?? 6,
        column: "opens_at",
        code: "invalid_date",
        detail: cellToString(opensEntry?.cell),
      });
    } else if (opensParsed.provided) {
      formSettings.opens_at = opensParsed.iso;
    }

    const closesParsed = parseDateCell(closesEntry?.cell);
    if (closesParsed.provided && !closesParsed.iso) {
      errors.push({
        sheet: settingsSheet.name,
        row: closesEntry?.rowNum ?? 7,
        column: "closes_at",
        code: "invalid_date",
        detail: cellToString(closesEntry?.cell),
      });
    } else if (closesParsed.provided) {
      formSettings.closes_at = closesParsed.iso;
    }

    if (
      opensParsed.iso &&
      closesParsed.iso &&
      Date.parse(closesParsed.iso) <= Date.parse(opensParsed.iso)
    ) {
      errors.push({
        sheet: settingsSheet.name,
        row: closesEntry?.rowNum ?? 7,
        column: "closes_at",
        code: "window_invalid",
      });
    }

    const multiParsed = parseBoolCell(multiEntry?.cell, true);
    if (!multiParsed.ok) {
      errors.push({
        sheet: settingsSheet.name,
        row: multiEntry?.rowNum ?? 8,
        column: "allow_multiple_submissions",
        code: "invalid_boolean",
        detail: cellToString(multiEntry?.cell),
      });
    } else if (multiParsed.provided) {
      formSettings.allow_multiple_submissions = multiParsed.value;
    }

    const audModeRaw = cellToString(audModeEntry?.cell);
    const audPlansRaw = cellToString(audPlansEntry?.cell);
    const audSegRaw = cellToString(audSegEntry?.cell);
    const audEmailRaw = cellToString(audEmailEntry?.cell);
    if (audModeRaw || audPlansRaw || audSegRaw || audEmailRaw) {
      const formAud = parseAudienceFromCells(
        settingsSheet.name,
        audModeEntry?.rowNum ?? 9,
        audModeRaw,
        audPlansRaw,
        audSegRaw,
        audEmailRaw,
        errors,
      );
      formSettings.audience_mode = formAud.audience_mode;
      formSettings.audience_plans = formAud.audience_plans;
      formSettings.audience_segments = formAud.audience_segments;
      formSettings.audience_emails = formAud.audience_emails;
    }

    hasFormSettings = Boolean(
      titleEn ||
        titleVi ||
        descEn ||
        descVi ||
        opensParsed.provided ||
        closesParsed.provided ||
        (multiParsed.ok && multiParsed.provided && !multiParsed.value) ||
        formSettings.audience_mode === "targeted",
    );
  }

  if (
    !formSettings.title &&
    !formSettings.title_vi &&
    options?.fallbackTitleFromFilename &&
    options.fallbackTitleFromFilename.trim()
  ) {
    formSettings.title = options.fallbackTitleFromFilename.trim().slice(0, FORM_TITLE_MAX_LENGTH);
    warnings.push({ code: "fallback_title_from_filename" });
  }

  // 2. Locate and validate Questions sheet
  const questionsSheet = findSheet(FEEDBACK_XLSX_SHEET_QUESTIONS);
  if (!questionsSheet) {
    errors.push({
      sheet: FEEDBACK_XLSX_SHEET_QUESTIONS,
      row: 1,
      column: FEEDBACK_XLSX_SHEET_QUESTIONS,
      code: "missing_questions_sheet",
    });
    return { ok: false, hasFormSettings, formSettings, questions: [], errors, warnings };
  }

  const headerRow = questionsSheet.rows[0] ?? [];
  const colIndex = new Map<string, number>();
  const extraCols: string[] = [];
  const knownColSet = new Set<string>(FEEDBACK_XLSX_QUESTION_COLUMNS);

  headerRow.forEach((cell, idx) => {
    const name = cellToString(cell).toLowerCase();
    if (!name) return;
    if (!colIndex.has(name)) colIndex.set(name, idx);
    if (!knownColSet.has(name)) extraCols.push(cellToString(cell));
  });

  if (extraCols.length > 0) {
    warnings.push({ code: "extra_columns_ignored", count: extraCols.length, columns: extraCols });
  }

  const hasPromptCol = colIndex.has("prompt_en") || colIndex.has("prompt_vi");
  if (!colIndex.has("question_type") || !hasPromptCol) {
    errors.push({
      sheet: questionsSheet.name,
      row: 1,
      column: !colIndex.has("question_type") ? "question_type" : "prompt_en",
      code: "missing_required_headers",
    });
    return { ok: false, hasFormSettings, formSettings, questions: [], errors, warnings };
  }

  const getCell = (row: RawWorkbookCell[], col: (typeof FEEDBACK_XLSX_QUESTION_COLUMNS)[number]) => {
    const idx = colIndex.get(col);
    return idx === undefined ? undefined : row[idx];
  };

  // Identify populated rows vs blank rows (ignoring trailing empty spreadsheet rows for warning clarity)
  const populatedRowIndices: number[] = [];
  let blankInMiddleCount = 0;
  let lastPopulatedSeen = -1;
  for (let r = 1; r < questionsSheet.rows.length; r++) {
    const row = questionsSheet.rows[r] ?? [];
    const hasAny = FEEDBACK_XLSX_QUESTION_COLUMNS.some((col) => {
      const idx = colIndex.get(col);
      return idx !== undefined && cellToString(row[idx]).length > 0;
    });
    if (hasAny) {
      populatedRowIndices.push(r);
      lastPopulatedSeen = r;
    }
  }
  for (let r = 1; r < lastPopulatedSeen; r++) {
    if (!populatedRowIndices.includes(r)) blankInMiddleCount++;
  }
  if (blankInMiddleCount > 0) {
    warnings.push({ code: "blank_rows_skipped", count: blankInMiddleCount });
  }

  if (populatedRowIndices.length === 0) {
    errors.push({
      sheet: questionsSheet.name,
      row: 2,
      column: "question_type",
      code: "empty_questions_sheet",
    });
    return { ok: false, hasFormSettings, formSettings, questions: [], errors, warnings };
  }

  const existingCount = options?.importMode === "append" ? options.existingQuestionCount ?? 0 : 0;
  if (populatedRowIndices.length + existingCount > FEEDBACK_MAX_QUESTIONS) {
    errors.push({
      sheet: questionsSheet.name,
      row: populatedRowIndices[FEEDBACK_MAX_QUESTIONS - existingCount]
        ? populatedRowIndices[FEEDBACK_MAX_QUESTIONS - existingCount]! + 1
        : 2,
      column: "question_type",
      code: "too_many_questions",
      detail: String(populatedRowIndices.length + existingCount),
    });
    return { ok: false, hasFormSettings, formSettings, questions: [], errors, warnings };
  }

  const parsedQuestions: AdminFeedbackQuestion[] = [];

  for (let i = 0; i < populatedRowIndices.length; i++) {
    const r = populatedRowIndices[i]!;
    const row = questionsSheet.rows[r] ?? [];
    const excelRow = r + 1;
    const sheetName = questionsSheet.name;

    const rawType = cellToString(getCell(row, "question_type")).toLowerCase();
    const typeValid = KNOWN_QUESTION_TYPES.has(rawType);
    if (!typeValid) {
      errors.push({
        sheet: sheetName,
        row: excelRow,
        column: "question_type",
        code: "invalid_question_type",
        detail: rawType || "(empty)",
      });
    }
    const qType = (typeValid ? rawType : "short_answer") as FeedbackQuestionType;

    const reqParsed = parseBoolCell(getCell(row, "required"), false);
    if (!reqParsed.ok) {
      errors.push({
        sheet: sheetName,
        row: excelRow,
        column: "required",
        code: "invalid_boolean",
        detail: cellToString(getCell(row, "required")),
      });
    }

    const promptEn = cellToString(getCell(row, "prompt_en"));
    const promptVi = cellToString(getCell(row, "prompt_vi"));
    if (!promptEn && !promptVi) {
      errors.push({
        sheet: sheetName,
        row: excelRow,
        column: "prompt_en",
        code: "prompt_required",
      });
    }
    if (promptEn.length > QUESTION_PROMPT_MAX_LENGTH) {
      errors.push({ sheet: sheetName, row: excelRow, column: "prompt_en", code: "prompt_too_long" });
    }
    if (promptVi.length > QUESTION_PROMPT_MAX_LENGTH) {
      errors.push({ sheet: sheetName, row: excelRow, column: "prompt_vi", code: "prompt_too_long" });
    }

    const descEn = cellToString(getCell(row, "description_en"));
    const descVi = cellToString(getCell(row, "description_vi"));
    if (descEn.length > QUESTION_DESC_MAX_LENGTH) {
      errors.push({
        sheet: sheetName,
        row: excelRow,
        column: "description_en",
        code: "question_description_too_long",
      });
    }
    if (descVi.length > QUESTION_DESC_MAX_LENGTH) {
      errors.push({
        sheet: sheetName,
        row: excelRow,
        column: "description_vi",
        code: "question_description_too_long",
      });
    }

    let config: FeedbackQuestionConfig = {};
    if (qType === "short_answer") {
      config = { max_length: SHORT_ANSWER_MAX_LENGTH };
    } else if (qType === "paragraph") {
      config = { max_length: PARAGRAPH_MAX_LENGTH };
    } else if (qType === "multiple_choice" || qType === "checkboxes" || qType === "dropdown") {
      const rawEn = cellToString(getCell(row, "options_en"));
      const rawVi = cellToString(getCell(row, "options_vi"));
      const listEn = rawEn ? rawEn.split("|").map((s) => s.trim()) : [];
      const listVi = rawVi ? rawVi.split("|").map((s) => s.trim()) : [];

      if (listEn.length > 0 && listVi.length > 0 && listEn.length !== listVi.length) {
        errors.push({
          sheet: sheetName,
          row: excelRow,
          column: "options_vi",
          code: "options_count_mismatch",
          detail: `${listEn.length} EN vs ${listVi.length} VI`,
        });
      }

      const maxLen = Math.max(listEn.length, listVi.length);
      const opts: FeedbackOption[] = [];
      let anyOptTooLong = false;
      for (let oi = 0; oi < maxLen; oi++) {
        const label = listEn[oi] ?? "";
        const labelVi = listVi[oi] ?? "";
        if (!label && !labelVi) continue;
        if (label.length > OPTION_LABEL_MAX_LENGTH || labelVi.length > OPTION_LABEL_MAX_LENGTH) {
          anyOptTooLong = true;
        }
        opts.push({ id: makeOptionId(), label, label_vi: labelVi });
      }
      if (anyOptTooLong) {
        errors.push({
          sheet: sheetName,
          row: excelRow,
          column: "options_en",
          code: "option_label_too_long",
        });
      }
      if (opts.length < 2) {
        errors.push({
          sheet: sheetName,
          row: excelRow,
          column: "options_en",
          code: "options_min_two",
        });
      } else if (opts.length > 50) {
        errors.push({
          sheet: sheetName,
          row: excelRow,
          column: "options_en",
          code: "options_max_fifty",
        });
      }

      const allowOtherParsed = parseBoolCell(getCell(row, "allow_other"), false);
      if (!allowOtherParsed.ok) {
        errors.push({
          sheet: sheetName,
          row: excelRow,
          column: "allow_other",
          code: "invalid_boolean",
          detail: cellToString(getCell(row, "allow_other")),
        });
      } else if (qType === "dropdown" && allowOtherParsed.provided && allowOtherParsed.value) {
        warnings.push({ code: "dropdown_other_ignored", row: excelRow });
      }
      config = {
        options: opts,
        allow_other: qType === "dropdown" ? false : allowOtherParsed.ok ? allowOtherParsed.value : false,
      };
    } else if (qType === "linear_scale") {
      const minCell = parseIntCell(getCell(row, "scale_min"));
      const maxCell = parseIntCell(getCell(row, "scale_max"));
      const min = minCell.provided ? (minCell.value ?? Number.NaN) : 1;
      const max = maxCell.provided ? (maxCell.value ?? Number.NaN) : 5;
      if (
        !Number.isInteger(min) ||
        !Number.isInteger(max) ||
        min < 0 ||
        min > 1 ||
        max < 2 ||
        max > 10 ||
        min >= max
      ) {
        errors.push({
          sheet: sheetName,
          row: excelRow,
          column: "scale_min",
          code: "invalid_scale_bounds",
        });
      }
      const minLabelEn = cellToString(getCell(row, "scale_min_label_en"));
      const minLabelVi = cellToString(getCell(row, "scale_min_label_vi"));
      const maxLabelEn = cellToString(getCell(row, "scale_max_label_en"));
      const maxLabelVi = cellToString(getCell(row, "scale_max_label_vi"));
      if (
        minLabelEn.length > SCALE_LABEL_MAX_LENGTH ||
        minLabelVi.length > SCALE_LABEL_MAX_LENGTH ||
        maxLabelEn.length > SCALE_LABEL_MAX_LENGTH ||
        maxLabelVi.length > SCALE_LABEL_MAX_LENGTH
      ) {
        errors.push({
          sheet: sheetName,
          row: excelRow,
          column: "scale_min_label_en",
          code: "scale_label_too_long",
        });
      }
      config = {
        min: Number.isInteger(min) ? min : 1,
        max: Number.isInteger(max) ? max : 5,
        min_label: minLabelEn,
        min_label_vi: minLabelVi,
        max_label: maxLabelEn,
        max_label_vi: maxLabelVi,
      };
    } else if (qType === "star_rating") {
      const maxCell = parseIntCell(getCell(row, "scale_max"));
      const max = maxCell.provided ? (maxCell.value ?? Number.NaN) : 5;
      if (!Number.isInteger(max) || max < 3 || max > 10) {
        errors.push({
          sheet: sheetName,
          row: excelRow,
          column: "scale_max",
          code: "invalid_star_max",
        });
      }
      config = { max: Number.isInteger(max) ? max : 5 };
    } else if (qType === "file_upload") {
      const rawCats = cellToString(getCell(row, "file_categories"));
      const cats: FeedbackFileCategory[] = [];
      const badCats: string[] = [];
      for (const token of splitCommaList(rawCats)) {
        const lower = token.toLowerCase();
        if (!KNOWN_FILE_CATS.has(lower)) badCats.push(token);
        else if (!cats.includes(lower as FeedbackFileCategory)) {
          cats.push(lower as FeedbackFileCategory);
        }
      }
      if (badCats.length > 0) {
        errors.push({
          sheet: sheetName,
          row: excelRow,
          column: "file_categories",
          code: "invalid_file_categories",
          detail: badCats.join(", "),
        });
      }
      config = {
        max_size_bytes: FEEDBACK_FILE_MAX_BYTES,
        allowed_categories: cats,
      };
    }

    const audience = parseAudienceFromCells(
      sheetName,
      excelRow,
      cellToString(getCell(row, "audience_mode")),
      cellToString(getCell(row, "audience_plans")),
      cellToString(getCell(row, "audience_segments")),
      cellToString(getCell(row, "audience_emails")),
      errors,
    );

    parsedQuestions.push({
      id: makeQuestionUuid(),
      question_type: qType,
      prompt: promptEn,
      prompt_vi: promptVi,
      description: descEn,
      description_vi: descVi,
      required: reqParsed.ok ? reqParsed.value : false,
      sort_order: i,
      config,
      ...audience,
    });
  }

  return {
    ok: errors.length === 0,
    hasFormSettings,
    formSettings,
    questions: errors.length === 0 ? parsedQuestions : [],
    errors,
    warnings,
  };
}
