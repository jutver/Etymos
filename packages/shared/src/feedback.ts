/**
 * Shared types, bilingual resolution, question-level audience matching,
 * validation, display formatting, and CSV export for Feedback Forms (feature 012).
 */

export type FeedbackLanguage = "en" | "vi";

export type FeedbackQuestionType =
  | "short_answer"
  | "paragraph"
  | "multiple_choice"
  | "checkboxes"
  | "dropdown"
  | "linear_scale"
  | "star_rating"
  | "file_upload";

export type FeedbackAudienceMode = "all" | "targeted";
export type FeedbackPlanTarget = "free" | "student" | "professional";
export type FeedbackSegmentTarget =
  | "purchased_pack"
  | "spent_pack"
  | "paying_customer"
  | "non_paying";

export const FEEDBACK_QUESTION_TYPES: readonly FeedbackQuestionType[] = [
  "short_answer",
  "paragraph",
  "multiple_choice",
  "checkboxes",
  "dropdown",
  "linear_scale",
  "star_rating",
  "file_upload",
];

export const FEEDBACK_UPLOAD_BUCKET = "feedback-uploads";
export const FEEDBACK_FILE_MAX_BYTES = 5 * 1024 * 1024; // 5 MB (5,242,880 bytes)

export type FeedbackFileCategory = "image" | "pdf" | "document" | "spreadsheet" | "text";

export const FEEDBACK_FILE_CATEGORIES: readonly FeedbackFileCategory[] = [
  "image",
  "pdf",
  "document",
  "spreadsheet",
  "text",
];

export const FEEDBACK_FILE_CATEGORY_SPECS: Record<
  FeedbackFileCategory,
  { mimes: readonly string[]; extensions: readonly string[] }
> = {
  image: {
    mimes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
    extensions: [".jpg", ".jpeg", ".png", ".webp", ".gif"],
  },
  pdf: {
    mimes: ["application/pdf"],
    extensions: [".pdf"],
  },
  document: {
    mimes: [
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/rtf",
    ],
    extensions: [".doc", ".docx", ".rtf"],
  },
  spreadsheet: {
    mimes: [
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "text/csv",
    ],
    extensions: [".xls", ".xlsx", ".csv"],
  },
  text: {
    mimes: ["text/plain"],
    extensions: [".txt"],
  },
};

export const FEEDBACK_ALL_ALLOWED_MIMES: readonly string[] = FEEDBACK_FILE_CATEGORIES.flatMap(
  (cat) => FEEDBACK_FILE_CATEGORY_SPECS[cat].mimes,
);

export const FEEDBACK_ALL_ALLOWED_EXTENSIONS: readonly string[] = FEEDBACK_FILE_CATEGORIES.flatMap(
  (cat) => FEEDBACK_FILE_CATEGORY_SPECS[cat].extensions,
);

const FEEDBACK_EXT_TO_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".rtf": "application/rtf",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".csv": "text/csv",
  ".txt": "text/plain",
};

export const FEEDBACK_PLAN_TARGETS: readonly FeedbackPlanTarget[] = [
  "free",
  "student",
  "professional",
];

export const FEEDBACK_SEGMENT_TARGETS: readonly FeedbackSegmentTarget[] = [
  "purchased_pack",
  "spent_pack",
  "paying_customer",
  "non_paying",
];

export const SHORT_ANSWER_MAX_LENGTH = 300;
export const PARAGRAPH_MAX_LENGTH = 5000;
export const OTHER_TEXT_MAX_LENGTH = 300;
export const FORM_TITLE_MAX_LENGTH = 200;
export const FORM_DESC_MAX_LENGTH = 2000;
export const QUESTION_PROMPT_MAX_LENGTH = 500;
export const QUESTION_DESC_MAX_LENGTH = 1000;
export const OPTION_LABEL_MAX_LENGTH = 200;
export const SCALE_LABEL_MAX_LENGTH = 100;
export const FEEDBACK_MAX_QUESTIONS = 100;

export interface FeedbackAudienceRule {
  audience_mode: FeedbackAudienceMode;
  audience_plans: FeedbackPlanTarget[];
  audience_segments: FeedbackSegmentTarget[];
  audience_emails: string[];
}

export interface FeedbackOption {
  id: string;
  label: string;
  label_vi: string;
}

export interface FeedbackQuestionConfig {
  max_length?: number;
  options?: FeedbackOption[];
  allow_other?: boolean;
  min?: number;
  max?: number;
  min_label?: string;
  min_label_vi?: string;
  max_label?: string;
  max_label_vi?: string;
  max_size_bytes?: number;
  allowed_categories?: FeedbackFileCategory[];
}

export interface FeedbackFormConfig extends FeedbackAudienceRule {
  id: number;
  title: string;
  title_vi: string;
  description: string;
  description_vi: string;
  is_visible: boolean;
  is_archived: boolean;
  sort_order: number;
  opens_at: string | null;
  closes_at: string | null;
  allow_multiple_submissions: boolean;
  updated_by?: string | null;
  created_at?: string;
  updated_at: string;
}

export interface AdminFeedbackFormListItem extends FeedbackFormConfig {
  question_count: number;
  total_submissions: number;
  last_submission_at: string | null;
}

export type FeedbackSubmissionStatus =
  | "open"
  | "not_open_yet"
  | "closed"
  | "already_submitted"
  | "no_questions"
  | "hidden";

export interface FeedbackQuestionPublic {
  id: string;
  question_type: FeedbackQuestionType;
  prompt: string;
  prompt_vi: string;
  description: string;
  description_vi: string;
  required: boolean;
  sort_order: number;
  config: FeedbackQuestionConfig;
}

export interface AdminFeedbackQuestion extends FeedbackQuestionPublic {
  audience_mode: FeedbackAudienceMode;
  audience_plans: FeedbackPlanTarget[];
  audience_segments: FeedbackSegmentTarget[];
  audience_emails: string[];
  is_archived?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface FeedbackCustomerContext {
  effective_plan: FeedbackPlanTarget;
  purchased_pack: boolean;
  spent_pack: boolean;
  paying_customer: boolean;
}

export interface FeedbackAnswerInput {
  text?: string;
  option_id?: string | null;
  option_ids?: string[];
  other_selected?: boolean;
  other_text?: string;
  number?: number | null;
  storage_path?: string;
  file_name?: string;
  mime_type?: string;
  size_bytes?: number;
}

export interface FeedbackAnswerValue {
  text?: string;
  option_id?: string;
  option_label?: string;
  option_label_vi?: string;
  option_ids?: string[];
  options?: FeedbackOption[];
  other_selected?: boolean;
  other_text?: string;
  number?: number;
  storage_path?: string;
  file_name?: string;
  mime_type?: string;
  size_bytes?: number;
}

export interface FeedbackFormSnapshot {
  id?: number;
  title: string;
  title_vi: string;
  description: string;
  description_vi: string;
}

export interface FeedbackQuestionSnapshot {
  prompt: string;
  prompt_vi: string;
  description: string;
  description_vi: string;
  required: boolean;
  config: FeedbackQuestionConfig;
}

export interface FeedbackSubmissionSummary {
  id: string;
  form_id: number;
  submission_key?: string;
  user_id: string;
  submitter_email: string;
  submitter_name: string | null;
  customer_context: FeedbackCustomerContext;
  form_snapshot: FeedbackFormSnapshot;
  answer_count: number;
  question_count: number;
  created_at: string;
}

export interface FeedbackSubmissionAnswer {
  id: string;
  submission_id: string;
  question_id: string | null;
  sort_order: number;
  question_type: FeedbackQuestionType;
  question_snapshot: FeedbackQuestionSnapshot;
  answer_value: FeedbackAnswerValue;
  is_answered: boolean;
  file_deleted_at?: string | null;
  created_at: string;
}

export interface MyFeedbackFormSummary {
  id: number;
  title: string;
  title_vi: string;
  description: string;
  description_vi: string;
  sort_order: number;
  opens_at: string | null;
  closes_at: string | null;
  allow_multiple_submissions: boolean;
  updated_at: string;
}

export interface MyFeedbackFormItem {
  form: MyFeedbackFormSummary;
  questions: FeedbackQuestionPublic[];
  submission_status: Exclude<FeedbackSubmissionStatus, "hidden" | "no_questions">;
  can_submit: boolean;
  past_submission_count: number;
}

export interface MyFeedbackState {
  is_visible: boolean;
  has_any_visible_form: boolean;
  can_access_section: boolean;
  past_submission_count: number;
  forms: MyFeedbackFormItem[];
}

export interface AdminFeedbackFormPayload {
  form: FeedbackFormConfig;
  questions: AdminFeedbackQuestion[];
  total_submissions: number;
  question_response_counts: Record<string, number>;
}

export interface AdminFeedbackOptionCount {
  id: string;
  label: string;
  label_vi: string;
  count: number;
  pct: number;
}

export interface AdminFeedbackTextEntry {
  submission_id: string;
  text: string;
  submitter_email: string;
  created_at: string;
}

export interface AdminFeedbackFileEntry {
  submission_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  storage_path: string;
  file_deleted_at?: string | null;
  submitter_email: string;
  created_at: string;
}

export interface AdminFeedbackQuestionSummary {
  question_id: string | null;
  question_type: FeedbackQuestionType;
  is_archived: boolean;
  type_changed: boolean;
  prompt: string;
  prompt_vi: string;
  config: FeedbackQuestionConfig;
  audience_mode: FeedbackAudienceMode;
  audience_plans: FeedbackPlanTarget[];
  audience_segments: FeedbackSegmentTarget[];
  audience_emails_count: number;
  presented_count: number;
  answered_count: number;
  option_counts: AdminFeedbackOptionCount[] | null;
  other_count: number;
  other_pct: number;
  other_samples: string[];
  scale_average: number | null;
  scale_distribution: { value: number; count: number; pct: number }[] | null;
  text_answers: AdminFeedbackTextEntry[] | null;
  file_answers: AdminFeedbackFileEntry[] | null;
}

export interface AdminFeedbackSummary {
  total_submissions: number;
  unique_respondents: number;
  questions: AdminFeedbackQuestionSummary[];
}

export interface AdminFeedbackSubmissionsPage {
  total: number;
  rows: FeedbackSubmissionSummary[];
}

export interface AdminFeedbackExportRow extends FeedbackSubmissionSummary {
  answers: FeedbackSubmissionAnswer[];
}

export interface AdminFeedbackExportBatch {
  total: number;
  rows: AdminFeedbackExportRow[];
}

export type FeedbackAdminValidationCode =
  | "form_title_required"
  | "form_title_too_long"
  | "form_description_too_long"
  | "schedule_window_invalid"
  | "publish_requires_question"
  | "form_archived_cannot_publish"
  | "form_audience_empty_target"
  | "questions_too_many"
  | "question_prompt_required"
  | "question_prompt_too_long"
  | "question_description_too_long"
  | "options_min_two"
  | "options_max_fifty"
  | "option_id_invalid"
  | "option_label_required"
  | "option_label_too_long"
  | "scale_bounds_invalid"
  | "scale_label_too_long"
  | "star_max_invalid"
  | "file_max_size_invalid"
  | "file_categories_invalid"
  | "audience_empty_target";

export interface FeedbackFormValidationError {
  scope: "form" | "question";
  questionIndex?: number;
  questionId?: string;
  code: FeedbackAdminValidationCode;
}

export type FeedbackAnswerErrorCode =
  | "required"
  | "other_text_required"
  | "other_text_too_long"
  | "text_too_long"
  | "invalid_option"
  | "invalid_number"
  | "file_too_large"
  | "file_type_not_allowed"
  | "invalid_file";

/** Return the allowed MIME types for a `file_upload` question config. */
export function allowedMimesForQuestion(config?: FeedbackQuestionConfig): string[] {
  const cats = config?.allowed_categories;
  if (!cats || cats.length === 0) {
    return [...FEEDBACK_ALL_ALLOWED_MIMES];
  }
  const mimes = new Set<string>();
  for (const cat of cats) {
    const spec = FEEDBACK_FILE_CATEGORY_SPECS[cat];
    if (spec) {
      for (const m of spec.mimes) mimes.add(m);
    }
  }
  return [...mimes];
}

/** Return the `<input accept="...">` attribute value for a `file_upload` question config. */
export function allowedAcceptAttrForQuestion(config?: FeedbackQuestionConfig): string {
  const cats = config?.allowed_categories;
  if (!cats || cats.length === 0) {
    return FEEDBACK_ALL_ALLOWED_EXTENSIONS.join(",");
  }
  const exts = new Set<string>();
  for (const cat of cats) {
    const spec = FEEDBACK_FILE_CATEGORY_SPECS[cat];
    if (spec) {
      for (const ext of spec.extensions) exts.add(ext);
    }
  }
  return [...exts].join(",");
}

function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

/** Resolve the effective MIME type for an uploaded file without trusting renamed active content. */
export function inferFeedbackFileMime(file: { name: string; type: string }): string {
  let raw = (file.type || "").trim().toLowerCase();
  if (raw === "image/jpg") raw = "image/jpeg";
  const ext = fileExtension(file.name);
  if (FEEDBACK_ALL_ALLOWED_MIMES.includes(raw)) {
    // Windows browsers often report `.csv` with `application/vnd.ms-excel`.
    if (ext === ".csv" && raw === "application/vnd.ms-excel") return "text/csv";
    return raw;
  }
  if (!raw || raw === "application/octet-stream") {
    return FEEDBACK_EXT_TO_MIME[ext] ?? "";
  }
  return raw;
}

/** Validate a locally picked file against size (max 5 MB) and allowed MIME categories. */
export function validateSelectedFeedbackFile(
  file: { name: string; type: string; size: number },
  config?: FeedbackQuestionConfig,
):
  | { ok: true; mimeType: string }
  | { ok: false; code: "file_too_large" | "file_type_not_allowed" | "invalid_file" } {
  const cleanName = (file.name ?? "").trim();
  if (!cleanName || !Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, code: "invalid_file" };
  }
  const maxBytes = Math.min(config?.max_size_bytes ?? FEEDBACK_FILE_MAX_BYTES, FEEDBACK_FILE_MAX_BYTES);
  if (file.size > maxBytes) {
    return { ok: false, code: "file_too_large" };
  }
  const mimeType = inferFeedbackFileMime(file);
  if (!mimeType || !allowedMimesForQuestion(config).includes(mimeType)) {
    return { ok: false, code: "file_type_not_allowed" };
  }
  return { ok: true, mimeType };
}

/** Format byte counts cleanly for file cards. */
export function formatFileSize(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb < 10 ? 2 : 1)} MB`;
}

/** Normalize a filename into an ASCII-safe object key segment while preserving its extension. */
export function sanitizeFeedbackFilename(name: string): string {
  const trimmed = (name ?? "").trim();
  const dot = trimmed.lastIndexOf(".");
  const rawStem = dot > 0 ? trimmed.slice(0, dot) : trimmed;
  const rawExt = dot > 0 ? trimmed.slice(dot).toLowerCase() : "";

  const cleanStem = rawStem
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "")
    .slice(0, 80);

  const cleanExt = rawExt.replace(/[^a-z0-9.]/g, "").slice(0, 12);
  return `${cleanStem || "file"}${cleanExt}`;
}

/** Pick primary language text, falling back to the other populated language. */
export function pickBilingual(
  en: string | null | undefined,
  vi: string | null | undefined,
  lang: FeedbackLanguage,
): string {
  const cleanEn = (en ?? "").trim();
  const cleanVi = (vi ?? "").trim();
  const [first, second] = lang === "vi" ? [cleanVi, cleanEn] : [cleanEn, cleanVi];
  return first || second || "";
}

/** Generate a fresh opaque option id for the question builder. */
export function makeOptionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `opt_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  }
  return `opt_${Math.random().toString(36).slice(2, 12)}`;
}

/** Sensible defaults when creating or switching to a question type. */
export function defaultConfigForQuestionType(
  type: FeedbackQuestionType,
  prev?: FeedbackQuestionConfig,
): FeedbackQuestionConfig {
  switch (type) {
    case "short_answer":
      return { max_length: SHORT_ANSWER_MAX_LENGTH };
    case "paragraph":
      return { max_length: PARAGRAPH_MAX_LENGTH };
    case "multiple_choice":
    case "checkboxes": {
      const existingOpts = prev?.options?.length ? prev.options : null;
      return {
        options: existingOpts ?? [
          { id: makeOptionId(), label: "", label_vi: "" },
          { id: makeOptionId(), label: "", label_vi: "" },
        ],
        allow_other: prev?.allow_other ?? false,
      };
    }
    case "dropdown": {
      const existingOpts = prev?.options?.length ? prev.options : null;
      return {
        options: existingOpts ?? [
          { id: makeOptionId(), label: "", label_vi: "" },
          { id: makeOptionId(), label: "", label_vi: "" },
        ],
        allow_other: false,
      };
    }
    case "linear_scale":
      return {
        min: prev?.min === 0 ? 0 : 1,
        max: typeof prev?.max === "number" && prev.max >= 2 && prev.max <= 10 ? prev.max : 5,
        min_label: prev?.min_label ?? "",
        min_label_vi: prev?.min_label_vi ?? "",
        max_label: prev?.max_label ?? "",
        max_label_vi: prev?.max_label_vi ?? "",
      };
    case "star_rating":
      return {
        max: typeof prev?.max === "number" && prev.max >= 3 && prev.max <= 10 ? prev.max : 5,
      };
    case "file_upload":
      return {
        max_size_bytes: FEEDBACK_FILE_MAX_BYTES,
        allowed_categories: Array.isArray(prev?.allowed_categories)
          ? prev.allowed_categories.filter((c): c is FeedbackFileCategory =>
              FEEDBACK_FILE_CATEGORIES.includes(c),
            )
          : [],
      };
  }
}

/** Union (OR) customer-segment evaluation mirroring PostgreSQL `feedback_question_matches_user`. */
export function matchesQuestionAudience(
  rule: FeedbackAudienceRule,
  profile: FeedbackCustomerContext & { email?: string | null },
): boolean {
  if (rule.audience_mode === "all") return true;
  if (rule.audience_plans.includes(profile.effective_plan)) return true;

  for (const seg of rule.audience_segments) {
    if (seg === "purchased_pack" && profile.purchased_pack) return true;
    if (seg === "spent_pack" && profile.spent_pack) return true;
    if (seg === "paying_customer" && profile.paying_customer) return true;
    if (seg === "non_paying" && !profile.paying_customer) return true;
  }

  const normalizedEmail = (profile.email ?? "").trim().toLowerCase();
  if (
    normalizedEmail &&
    rule.audience_emails.some((e) => e.trim().toLowerCase() === normalizedEmail)
  ) {
    return true;
  }
  return false;
}

/** Evaluate two-level form + per-question audience eligibility. */
export function matchesFormAndQuestionsAudience(
  formAudience: FeedbackAudienceRule,
  questions: AdminFeedbackQuestion[],
  profile: FeedbackCustomerContext & { email?: string | null },
): { formMatches: boolean; questions: AdminFeedbackQuestion[] } {
  if (!matchesQuestionAudience(formAudience, profile)) {
    return { formMatches: false, questions: [] };
  }
  return {
    formMatches: true,
    questions: questions.filter((q) => matchesQuestionAudience(q, profile)),
  };
}

/** Evaluate whether a schedule window is open, not open yet, or closed at `nowMs`. */
export function computeFeedbackWindowStatus(
  opensAt: string | null | undefined,
  closesAt: string | null | undefined,
  nowMs = Date.now(),
): "open" | "not_open_yet" | "closed" {
  const openMs = opensAt ? Date.parse(opensAt) : Number.NaN;
  if (Number.isFinite(openMs) && nowMs < openMs) return "not_open_yet";
  const closeMs = closesAt ? Date.parse(closesAt) : Number.NaN;
  if (Number.isFinite(closeMs) && nowMs > closeMs) return "closed";
  return "open";
}

/** Validate the admin Feedback questionnaire + questions against `data-model.md` constraints. */
export function validateAdminFeedbackForm(
  form: Pick<FeedbackFormConfig, "title" | "title_vi" | "description" | "description_vi" | "is_visible"> &
    Partial<
      Pick<
        FeedbackFormConfig,
        | "opens_at"
        | "closes_at"
        | "allow_multiple_submissions"
        | "is_archived"
        | "audience_mode"
        | "audience_plans"
        | "audience_segments"
        | "audience_emails"
      >
    >,
  questions: AdminFeedbackQuestion[],
): FeedbackFormValidationError[] {
  const errors: FeedbackFormValidationError[] = [];
  const titleEn = form.title ?? "";
  const titleVi = form.title_vi ?? "";
  const descEn = form.description ?? "";
  const descVi = form.description_vi ?? "";

  if (!titleEn.trim() && !titleVi.trim()) {
    errors.push({ scope: "form", code: "form_title_required" });
  }
  if (titleEn.length > FORM_TITLE_MAX_LENGTH || titleVi.length > FORM_TITLE_MAX_LENGTH) {
    errors.push({ scope: "form", code: "form_title_too_long" });
  }
  if (descEn.length > FORM_DESC_MAX_LENGTH || descVi.length > FORM_DESC_MAX_LENGTH) {
    errors.push({ scope: "form", code: "form_description_too_long" });
  }
  if (form.opens_at && form.closes_at) {
    const openMs = Date.parse(form.opens_at);
    const closeMs = Date.parse(form.closes_at);
    if (!Number.isFinite(openMs) || !Number.isFinite(closeMs) || closeMs <= openMs) {
      errors.push({ scope: "form", code: "schedule_window_invalid" });
    }
  }
  if (form.audience_mode === "targeted") {
    const cleanEmails = (form.audience_emails ?? []).map((e) => e.trim()).filter(Boolean);
    if (
      (form.audience_plans ?? []).length === 0 &&
      (form.audience_segments ?? []).length === 0 &&
      cleanEmails.length === 0
    ) {
      errors.push({ scope: "form", code: "form_audience_empty_target" });
    }
  }
  if (form.is_archived && form.is_visible) {
    errors.push({ scope: "form", code: "form_archived_cannot_publish" });
  }
  if (form.is_visible && questions.length === 0) {
    errors.push({ scope: "form", code: "publish_requires_question" });
  }
  if (questions.length > FEEDBACK_MAX_QUESTIONS) {
    errors.push({ scope: "form", code: "questions_too_many" });
  }

  questions.forEach((q, idx) => {
    const pushQ = (code: FeedbackAdminValidationCode) =>
      errors.push({ scope: "question", questionIndex: idx, questionId: q.id, code });

    if (!q.prompt.trim() && !q.prompt_vi.trim()) {
      pushQ("question_prompt_required");
    }
    if (q.prompt.length > QUESTION_PROMPT_MAX_LENGTH || q.prompt_vi.length > QUESTION_PROMPT_MAX_LENGTH) {
      pushQ("question_prompt_too_long");
    }
    if (
      q.description.length > QUESTION_DESC_MAX_LENGTH ||
      q.description_vi.length > QUESTION_DESC_MAX_LENGTH
    ) {
      pushQ("question_description_too_long");
    }

    if (
      q.question_type === "multiple_choice" ||
      q.question_type === "checkboxes" ||
      q.question_type === "dropdown"
    ) {
      const options = q.config.options ?? [];
      if (options.length < 2) pushQ("options_min_two");
      if (options.length > 50) pushQ("options_max_fifty");
      const seen = new Set<string>();
      for (const opt of options) {
        const oid = (opt.id ?? "").trim();
        if (!oid || oid.length > 64 || seen.has(oid)) {
          pushQ("option_id_invalid");
          break;
        }
        seen.add(oid);
        if (!opt.label.trim() && !opt.label_vi.trim()) {
          pushQ("option_label_required");
          break;
        }
        if (
          opt.label.length > OPTION_LABEL_MAX_LENGTH ||
          opt.label_vi.length > OPTION_LABEL_MAX_LENGTH
        ) {
          pushQ("option_label_too_long");
          break;
        }
      }
    } else if (q.question_type === "linear_scale") {
      const min = q.config.min ?? 1;
      const max = q.config.max ?? 5;
      if (
        !Number.isInteger(min) ||
        !Number.isInteger(max) ||
        min < 0 ||
        min > 1 ||
        max < 2 ||
        max > 10 ||
        min >= max
      ) {
        pushQ("scale_bounds_invalid");
      }
      if (
        (q.config.min_label ?? "").length > SCALE_LABEL_MAX_LENGTH ||
        (q.config.min_label_vi ?? "").length > SCALE_LABEL_MAX_LENGTH ||
        (q.config.max_label ?? "").length > SCALE_LABEL_MAX_LENGTH ||
        (q.config.max_label_vi ?? "").length > SCALE_LABEL_MAX_LENGTH
      ) {
        pushQ("scale_label_too_long");
      }
    } else if (q.question_type === "star_rating") {
      const max = q.config.max ?? 5;
      if (!Number.isInteger(max) || max < 3 || max > 10) {
        pushQ("star_max_invalid");
      }
    } else if (q.question_type === "file_upload") {
      const maxBytes = q.config.max_size_bytes ?? FEEDBACK_FILE_MAX_BYTES;
      if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > FEEDBACK_FILE_MAX_BYTES) {
        pushQ("file_max_size_invalid");
      }
      const cats = q.config.allowed_categories;
      if (
        cats !== undefined &&
        (!Array.isArray(cats) || cats.some((c) => !FEEDBACK_FILE_CATEGORIES.includes(c)))
      ) {
        pushQ("file_categories_invalid");
      }
    }

    if (q.audience_mode === "targeted") {
      const cleanEmails = q.audience_emails.map((e) => e.trim()).filter(Boolean);
      if (
        q.audience_plans.length === 0 &&
        q.audience_segments.length === 0 &&
        cleanEmails.length === 0
      ) {
        pushQ("audience_empty_target");
      }
    }
  });

  return errors;
}

/** Validate the currently visible user answers against `questions`. */
export function validateUserFeedbackAnswers(
  questions: FeedbackQuestionPublic[],
  answers: Record<string, FeedbackAnswerInput>,
): Record<string, FeedbackAnswerErrorCode> {
  const errors: Record<string, FeedbackAnswerErrorCode> = {};

  for (const q of questions) {
    const input = answers[q.id] ?? {};
    const validOptionIds = new Set((q.config.options ?? []).map((o) => o.id));
    const allowOther = q.question_type !== "dropdown" && Boolean(q.config.allow_other);

    switch (q.question_type) {
      case "short_answer": {
        const val = (input.text ?? "").trim();
        const limit = q.config.max_length ?? SHORT_ANSWER_MAX_LENGTH;
        if (q.required && !val) errors[q.id] = "required";
        else if (val.length > limit) errors[q.id] = "text_too_long";
        break;
      }
      case "paragraph": {
        const val = (input.text ?? "").trim();
        const limit = q.config.max_length ?? PARAGRAPH_MAX_LENGTH;
        if (q.required && !val) errors[q.id] = "required";
        else if (val.length > limit) errors[q.id] = "text_too_long";
        break;
      }
      case "multiple_choice": {
        const otherSel = Boolean(input.other_selected);
        const optId = input.option_id ? String(input.option_id) : "";
        const otherText = (input.other_text ?? "").trim();
        if (otherSel) {
          if (!allowOther) errors[q.id] = "invalid_option";
          else if (!otherText) errors[q.id] = "other_text_required";
          else if (otherText.length > OTHER_TEXT_MAX_LENGTH) errors[q.id] = "other_text_too_long";
        } else if (optId) {
          if (!validOptionIds.has(optId)) errors[q.id] = "invalid_option";
        } else if (q.required) {
          errors[q.id] = "required";
        }
        break;
      }
      case "dropdown": {
        const optId = input.option_id ? String(input.option_id) : "";
        if (optId) {
          if (!validOptionIds.has(optId)) errors[q.id] = "invalid_option";
        } else if (q.required) {
          errors[q.id] = "required";
        }
        break;
      }
      case "checkboxes": {
        const selectedIds = input.option_ids ?? [];
        const otherSel = Boolean(input.other_selected);
        const otherText = (input.other_text ?? "").trim();
        if (selectedIds.some((id) => !validOptionIds.has(id))) {
          errors[q.id] = "invalid_option";
        } else if (otherSel && !allowOther) {
          errors[q.id] = "invalid_option";
        } else if (otherSel && !otherText) {
          errors[q.id] = "other_text_required";
        } else if (otherSel && otherText.length > OTHER_TEXT_MAX_LENGTH) {
          errors[q.id] = "other_text_too_long";
        } else if (q.required && selectedIds.length === 0 && !otherSel) {
          errors[q.id] = "required";
        }
        break;
      }
      case "linear_scale": {
        const min = q.config.min ?? 1;
        const max = q.config.max ?? 5;
        if (input.number === null || input.number === undefined) {
          if (q.required) errors[q.id] = "required";
        } else if (!Number.isInteger(input.number) || input.number < min || input.number > max) {
          errors[q.id] = "invalid_number";
        }
        break;
      }
      case "star_rating": {
        const max = q.config.max ?? 5;
        if (input.number === null || input.number === undefined) {
          if (q.required) errors[q.id] = "required";
        } else if (!Number.isInteger(input.number) || input.number < 1 || input.number > max) {
          errors[q.id] = "invalid_number";
        }
        break;
      }
      case "file_upload": {
        const hasFile = Boolean((input.file_name ?? "").trim() || (input.storage_path ?? "").trim());
        if (!hasFile) {
          if (q.required) errors[q.id] = "required";
        } else {
          const maxBytes = Math.min(
            q.config.max_size_bytes ?? FEEDBACK_FILE_MAX_BYTES,
            FEEDBACK_FILE_MAX_BYTES,
          );
          if (
            typeof input.size_bytes !== "number" ||
            !Number.isInteger(input.size_bytes) ||
            input.size_bytes < 1
          ) {
            errors[q.id] = "invalid_file";
          } else if (input.size_bytes > maxBytes) {
            errors[q.id] = "file_too_large";
          } else if (
            !allowedMimesForQuestion(q.config).includes((input.mime_type ?? "").trim().toLowerCase())
          ) {
            errors[q.id] = "file_type_not_allowed";
          }
        }
        break;
      }
    }
  }

  return errors;
}

/** Render an immutable submission answer snapshot into display text in `lang`. */
export function formatAnswerForDisplay(
  answer: Pick<FeedbackSubmissionAnswer, "question_type" | "question_snapshot" | "answer_value" | "is_answered">,
  lang: FeedbackLanguage,
): string {
  if (!answer.is_answered) return "";
  const v = answer.answer_value;
  const otherPrefix = lang === "vi" ? "Khác" : "Other";

  switch (answer.question_type) {
    case "short_answer":
    case "paragraph":
      return v.text ?? "";
    case "multiple_choice":
    case "dropdown":
      if (v.other_selected) {
        return v.other_text ? `${otherPrefix}: ${v.other_text}` : otherPrefix;
      }
      return pickBilingual(v.option_label, v.option_label_vi, lang) || v.option_id || "";
    case "checkboxes": {
      const parts: string[] = [];
      for (const opt of v.options ?? []) {
        parts.push(pickBilingual(opt.label, opt.label_vi, lang) || opt.id);
      }
      if (parts.length === 0 && v.option_ids?.length) {
        const snapOpts = answer.question_snapshot.config.options ?? [];
        for (const id of v.option_ids) {
          const found = snapOpts.find((o) => o.id === id);
          parts.push(found ? pickBilingual(found.label, found.label_vi, lang) : id);
        }
      }
      if (v.other_selected) {
        parts.push(v.other_text ? `${otherPrefix}: ${v.other_text}` : otherPrefix);
      }
      return parts.join(", ");
    }
    case "linear_scale":
      return typeof v.number === "number" ? String(v.number) : "";
    case "star_rating": {
      if (typeof v.number !== "number") return "";
      const max = answer.question_snapshot.config.max ?? 5;
      return `${v.number}/${max}`;
    }
    case "file_upload": {
      if (!v.file_name) return "";
      if (typeof v.size_bytes === "number" && v.size_bytes > 0) {
        return `${v.file_name} (${formatFileSize(v.size_bytes)})`;
      }
      return v.file_name;
    }
  }
}

function escapeCsvCell(raw: string): string {
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

/** Build an Excel-safe UTF-8 BOM + RFC 4180 CSV from collected submissions. */
export function buildFeedbackCsv(
  submissions: AdminFeedbackExportRow[],
  lang: FeedbackLanguage,
): string {
  interface ColumnDef {
    key: string;
    header: string;
    match: (a: FeedbackSubmissionAnswer) => boolean;
  }

  const columns: ColumnDef[] = [];
  const seenKeys = new Set<string>();

  for (const sub of submissions) {
    for (const ans of sub.answers) {
      const promptText =
        pickBilingual(ans.question_snapshot.prompt, ans.question_snapshot.prompt_vi, lang) ||
        ans.question_type;
      const key = `${ans.question_id ?? promptText}::${ans.question_type}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      columns.push({
        key,
        header: promptText,
        match: (a) => {
          const aPrompt =
            pickBilingual(a.question_snapshot.prompt, a.question_snapshot.prompt_vi, lang) ||
            a.question_type;
          return `${a.question_id ?? aPrompt}::${a.question_type}` === key;
        },
      });
    }
  }

  const metaHeaders =
    lang === "vi"
      ? [
          "Mã phản hồi",
          "Thời gian gửi",
          "Email",
          "Họ tên",
          "Gói hiện tại",
          "Đã mua gói lượt",
          "Đã dùng gói lượt",
          "Khách hàng trả phí",
        ]
      : [
          "Submission ID",
          "Submitted At",
          "Email",
          "Name",
          "Plan",
          "Purchased Pack",
          "Spent Pack",
          "Paying Customer",
        ];

  const yesLabel = lang === "vi" ? "Có" : "Yes";
  const noLabel = lang === "vi" ? "Không" : "No";

  const lines: string[] = [
    [...metaHeaders, ...columns.map((c) => c.header)].map(escapeCsvCell).join(","),
  ];

  for (const sub of submissions) {
    const ctx = sub.customer_context ?? {
      effective_plan: "free",
      purchased_pack: false,
      spent_pack: false,
      paying_customer: false,
    };
    const metaCells = [
      sub.id,
      sub.created_at,
      sub.submitter_email,
      sub.submitter_name ?? "",
      ctx.effective_plan,
      ctx.purchased_pack ? yesLabel : noLabel,
      ctx.spent_pack ? yesLabel : noLabel,
      ctx.paying_customer ? yesLabel : noLabel,
    ];
    const answerCells = columns.map((col) => {
      const match = sub.answers.find(col.match);
      return match ? formatAnswerForDisplay(match, lang) : "";
    });
    lines.push([...metaCells, ...answerCells].map(escapeCsvCell).join(","));
  }

  return `\uFEFF${lines.join("\r\n")}`;
}
