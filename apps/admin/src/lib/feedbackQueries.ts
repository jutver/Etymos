import {
  FEEDBACK_UPLOAD_BUCKET,
  buildFeedbackCsv,
  supabase,
  type AdminFeedbackExportBatch,
  type AdminFeedbackExportRow,
  type AdminFeedbackFormListItem,
  type AdminFeedbackFormPayload,
  type AdminFeedbackQuestion,
  type AdminFeedbackSubmissionsPage,
  type AdminFeedbackSummary,
  type FeedbackAudienceMode,
  type FeedbackFormConfig,
  type FeedbackLanguage,
  type FeedbackPlanTarget,
  type FeedbackSegmentTarget,
  type FeedbackSubmissionAnswer,
  type FeedbackXlsxImportMode,
} from "@etymos/shared";
import { extractErrorMessage, friendlyError } from "./errors";
import { t } from "./i18n";

export interface AdminFeedbackFormDraftInput {
  title: string;
  title_vi: string;
  description: string;
  description_vi: string;
  is_visible: boolean;
  opens_at: string | null;
  closes_at: string | null;
  allow_multiple_submissions: boolean;
  audience_mode: FeedbackAudienceMode;
  audience_plans: FeedbackPlanTarget[];
  audience_segments: FeedbackSegmentTarget[];
  audience_emails: string[];
  questions: AdminFeedbackQuestion[];
  source?: "manual" | "xlsx_import";
  importMode?: FeedbackXlsxImportMode | null;
}

export function friendlyFeedbackAdminError(err: unknown): string {
  const msg = extractErrorMessage(err);
  if (msg.includes("feedback_form_not_found")) {
    return t("Feedback form not found.");
  }
  if (msg.includes("feedback_form_has_submissions")) {
    return t("Forms with recorded responses cannot be deleted. Archive the form instead.");
  }
  if (msg.includes("feedback_form_cannot_publish_archived")) {
    return t("Restore this archived form before making it visible on the user site.");
  }
  if (msg.includes("feedback_empty_cannot_publish")) {
    return t("Add at least one valid question and a form title before showing Feedback on the user site.");
  }
  if (msg.includes("feedback_invalid_form:title_required")) {
    return t("Enter a form title in English or Vietnamese.");
  }
  if (msg.includes("feedback_invalid_form:title_length")) {
    return t("Form title must be 200 characters or fewer.");
  }
  if (msg.includes("feedback_invalid_form:description_length")) {
    return t("Form description must be 2,000 characters or fewer.");
  }
  if (msg.includes("feedback_invalid_form:window_invalid")) {
    return t("Close time must be after open time.");
  }
  if (msg.includes("feedback_invalid_form:audience_empty_target")) {
    return t("Form target audience requires at least one customer plan, segment, or email.");
  }
  if (msg.includes("feedback_invalid_form:too_many_questions")) {
    return t("A feedback form can contain at most 100 questions.");
  }
  const qMatch = /feedback_invalid_question:(\d+):([a-z0-9_]+)/i.exec(msg);
  if (qMatch) {
    const num = Number(qMatch[1]) + 1;
    const reason = qMatch[2];
    if (reason === "prompt_required") return t("Question {{num}} needs a prompt in English or Vietnamese.", { num });
    if (reason === "options_min_two") return t("Question {{num}} needs at least two options.", { num });
    if (reason === "option_label_required") return t("Every option in question {{num}} needs text in English or Vietnamese.", { num });
    if (reason === "scale_bounds_invalid") return t("Question {{num}} has invalid linear scale bounds.", { num });
    if (reason === "file_max_size_invalid") return t("Question {{num}} file size limit cannot exceed 5 MB.", { num });
    if (reason === "file_categories_invalid") return t("Question {{num}} has invalid allowed file types.", { num });
    if (reason === "audience_empty_target") return t("Question {{num}} must target at least one customer segment or email.", { num });
    return t("Question {{num}} has an invalid configuration.", { num });
  }
  return friendlyError(err);
}

function serializeQuestions(questions: AdminFeedbackQuestion[]) {
  return questions.map((q) => ({
    id: q.id,
    question_type: q.question_type,
    prompt: q.prompt,
    prompt_vi: q.prompt_vi,
    description: q.description,
    description_vi: q.description_vi,
    required: q.required,
    config: q.config,
    audience_mode: q.audience_mode,
    audience_plans: q.audience_plans,
    audience_segments: q.audience_segments,
    audience_emails: q.audience_emails,
  }));
}

export async function listAdminFeedbackForms(
  includeArchived = true,
): Promise<AdminFeedbackFormListItem[]> {
  const { data, error } = await supabase.rpc("admin_list_feedback_forms", {
    p_include_archived: includeArchived,
  });
  if (error) throw error;
  return ((data as { forms?: AdminFeedbackFormListItem[] } | null)?.forms ?? []) as AdminFeedbackFormListItem[];
}

export async function loadAdminFeedbackForm(formId: number): Promise<AdminFeedbackFormPayload> {
  const { data, error } = await supabase.rpc("admin_get_feedback_form", {
    p_form_id: formId,
  });
  if (error) throw error;
  return data as AdminFeedbackFormPayload;
}

export async function createAdminFeedbackForm(
  input: AdminFeedbackFormDraftInput,
): Promise<AdminFeedbackFormPayload> {
  const { data, error } = await supabase.rpc("admin_create_feedback_form", {
    p_title: input.title,
    p_title_vi: input.title_vi,
    p_description: input.description,
    p_description_vi: input.description_vi,
    p_is_visible: input.is_visible,
    p_questions: serializeQuestions(input.questions),
    p_opens_at: input.opens_at,
    p_closes_at: input.closes_at,
    p_allow_multiple_submissions: input.allow_multiple_submissions,
    p_audience_mode: input.audience_mode,
    p_audience_plans: input.audience_plans,
    p_audience_segments: input.audience_segments,
    p_audience_emails: input.audience_emails,
    p_source: input.source ?? "manual",
  });
  if (error) throw error;
  return data as AdminFeedbackFormPayload;
}

export async function saveAdminFeedbackForm(
  formId: number,
  input: AdminFeedbackFormDraftInput,
): Promise<AdminFeedbackFormPayload> {
  const { data, error } = await supabase.rpc("admin_save_feedback_form", {
    p_form_id: formId,
    p_title: input.title,
    p_title_vi: input.title_vi,
    p_description: input.description,
    p_description_vi: input.description_vi,
    p_is_visible: input.is_visible,
    p_questions: serializeQuestions(input.questions),
    p_opens_at: input.opens_at,
    p_closes_at: input.closes_at,
    p_allow_multiple_submissions: input.allow_multiple_submissions,
    p_audience_mode: input.audience_mode,
    p_audience_plans: input.audience_plans,
    p_audience_segments: input.audience_segments,
    p_audience_emails: input.audience_emails,
    p_import_mode: input.importMode ?? null,
  });
  if (error) throw error;
  return data as AdminFeedbackFormPayload;
}

export async function setAdminFeedbackVisibility(
  formId: number,
  isVisible: boolean,
): Promise<FeedbackFormConfig> {
  const { data, error } = await supabase.rpc("admin_set_feedback_visibility", {
    p_form_id: formId,
    p_is_visible: isVisible,
  });
  if (error) throw error;
  return data as FeedbackFormConfig;
}

export async function duplicateAdminFeedbackForm(
  formId: number,
): Promise<AdminFeedbackFormPayload> {
  const { data, error } = await supabase.rpc("admin_duplicate_feedback_form", {
    p_form_id: formId,
  });
  if (error) throw error;
  return data as AdminFeedbackFormPayload;
}

export async function archiveAdminFeedbackForm(
  formId: number,
  archived = true,
): Promise<FeedbackFormConfig> {
  const { data, error } = await supabase.rpc("admin_archive_feedback_form", {
    p_form_id: formId,
    p_archived: archived,
  });
  if (error) throw error;
  return data as FeedbackFormConfig;
}

export async function deleteAdminFeedbackForm(formId: number): Promise<void> {
  const { error } = await supabase.rpc("admin_delete_feedback_form", {
    p_form_id: formId,
  });
  if (error) throw error;
}

export async function reorderAdminFeedbackForms(
  formIds: number[],
): Promise<AdminFeedbackFormListItem[]> {
  const { data, error } = await supabase.rpc("admin_reorder_feedback_forms", {
    p_form_ids: formIds,
  });
  if (error) throw error;
  return ((data as { forms?: AdminFeedbackFormListItem[] } | null)?.forms ?? []) as AdminFeedbackFormListItem[];
}

export interface AdminFeedbackFilters {
  from: string;
  to: string;
  search: string;
}

function dateRangeParams(filters: AdminFeedbackFilters): {
  p_from: string | null;
  p_to: string | null;
  p_search: string | null;
} {
  const p_from = filters.from ? new Date(`${filters.from}T00:00:00`).toISOString() : null;
  const p_to = filters.to ? new Date(`${filters.to}T23:59:59.999`).toISOString() : null;
  const trimmed = filters.search.trim();
  return { p_from, p_to, p_search: trimmed || null };
}

export async function getAdminFeedbackSummary(
  formId: number,
  filters: AdminFeedbackFilters,
): Promise<AdminFeedbackSummary> {
  const { data, error } = await supabase.rpc("admin_feedback_summary", {
    p_form_id: formId,
    ...dateRangeParams(filters),
  });
  if (error) throw error;
  return data as AdminFeedbackSummary;
}

export async function listAdminFeedbackSubmissions(
  formId: number,
  filters: AdminFeedbackFilters,
  limit = 25,
  offset = 0,
): Promise<AdminFeedbackSubmissionsPage> {
  const { data, error } = await supabase.rpc("admin_feedback_submissions", {
    p_form_id: formId,
    ...dateRangeParams(filters),
    p_limit: limit,
    p_offset: offset,
  });
  if (error) throw error;
  return data as AdminFeedbackSubmissionsPage;
}

export async function getAdminSubmissionAnswers(
  submissionId: string,
): Promise<FeedbackSubmissionAnswer[]> {
  const { data, error } = await supabase
    .from("feedback_submission_answers")
    .select(
      "id, submission_id, question_id, sort_order, question_type, question_snapshot, answer_value, is_answered, file_deleted_at, created_at",
    )
    .eq("submission_id", submissionId)
    .order("sort_order", { ascending: true });
  if (error) throw error;
  return (data ?? []) as FeedbackSubmissionAnswer[];
}

export async function exportAdminFeedbackCsv(
  formId: number,
  filters: AdminFeedbackFilters,
  lang: FeedbackLanguage,
): Promise<string> {
  const batchSize = 100;
  let offset = 0;
  let total = 0;
  const allRows: AdminFeedbackExportRow[] = [];

  do {
    const { data, error } = await supabase.rpc("admin_feedback_export_batch", {
      p_form_id: formId,
      ...dateRangeParams(filters),
      p_limit: batchSize,
      p_offset: offset,
    });
    if (error) throw error;
    const batch = data as AdminFeedbackExportBatch;
    total = batch.total ?? 0;
    const rows = batch.rows ?? [];
    allRows.push(...rows);
    if (rows.length === 0) break;
    offset += rows.length;
  } while (offset < total);

  return buildFeedbackCsv(allRows, lang);
}

export async function getFeedbackFileSignedUrl(storagePath: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(FEEDBACK_UPLOAD_BUCKET)
    .createSignedUrl(storagePath, 300);
  if (error) throw error;
  if (!data?.signedUrl) throw new Error(t("Could not generate a download link for this file."));
  return data.signedUrl;
}
