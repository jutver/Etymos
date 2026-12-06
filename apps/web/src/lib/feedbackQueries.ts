import {
  FEEDBACK_UPLOAD_BUCKET,
  sanitizeFeedbackFilename,
  supabase,
  validateSelectedFeedbackFile,
  type FeedbackAnswerInput,
  type FeedbackQuestionConfig,
  type FeedbackSubmissionAnswer,
  type FeedbackSubmissionSummary,
  type MyFeedbackState,
} from "@etymos/shared";
import { t, tr } from "./i18n";

export const EMPTY_FEEDBACK_STATE: MyFeedbackState = {
  is_visible: false,
  has_any_visible_form: false,
  can_access_section: false,
  past_submission_count: 0,
  forms: [],
};

export interface SubmitFeedbackResult {
  submission_id: string;
  created_at: string;
  duplicate: boolean;
}

export interface UploadedFeedbackFile {
  storage_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
}

function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (
    typeof err === "object" &&
    err !== null &&
    "message" in err &&
    typeof (err as { message?: unknown }).message === "string"
  ) {
    return (err as { message: string }).message;
  }
  return "";
}

export function friendlyFeedbackWebError(err: unknown): string {
  const msg = extractErrorMessage(err);
  if (msg.includes("feedback_unavailable") || msg.includes("feedback_no_questions")) {
    return t("Feedback is currently unavailable or no longer applies to your account. Please refresh the page.");
  }
  if (msg.includes("feedback_not_open_yet")) {
    return t("This feedback form is not open for submissions yet.");
  }
  if (msg.includes("feedback_closed")) {
    return t("This feedback form is now closed for new submissions.");
  }
  if (msg.includes("feedback_already_submitted")) {
    return t("You have already submitted your response. Only one submission is allowed per account.");
  }
  if (msg.includes("feedback_ineligible_question")) {
    return t("Some questions changed while you were filling out the form. Please refresh and try again.");
  }
  if (msg.includes("feedback_validation_failed:required")) {
    return t("Please answer all required questions before submitting.");
  }
  if (msg.includes("feedback_validation_failed:other_text_required")) {
    return t("Please enter text for the \"Other\" option you selected.");
  }
  if (
    msg.includes("feedback_validation_failed:other_text_too_long") ||
    msg.includes("feedback_validation_failed:text_too_long")
  ) {
    return t("One of your written answers exceeds the maximum length.");
  }
  if (
    msg.includes("feedback_validation_failed:file_too_large") ||
    /payload too large|maximum allowed size/i.test(msg)
  ) {
    return t("Uploaded file exceeds the 5 MB limit.");
  }
  if (
    msg.includes("feedback_validation_failed:file_type_not_allowed") ||
    /mime type/i.test(msg)
  ) {
    return t("This file type is not supported for this question.");
  }
  if (msg.includes("feedback_validation_failed:invalid_file")) {
    return t("One of your uploaded files is invalid. Please choose it again.");
  }
  if (err instanceof TypeError && /fetch/i.test(err.message)) {
    return t("Couldn't reach the server. Check your connection and try again.");
  }
  return err instanceof Error && err.message ? err.message : t("Something went wrong. Please try again.");
}

export async function fetchMyFeedbackState(): Promise<MyFeedbackState> {
  const { data, error } = await supabase.rpc("my_feedback_state");
  if (error) throw error;
  return (data as MyFeedbackState | null) ?? EMPTY_FEEDBACK_STATE;
}

export async function submitUserFeedback(
  formId: number,
  submissionKey: string,
  answers: Record<string, FeedbackAnswerInput>,
): Promise<SubmitFeedbackResult> {
  const { data, error } = await supabase.rpc("submit_feedback", {
    p_form_id: formId,
    p_submission_key: submissionKey,
    p_answers: answers,
  });
  if (error) throw error;
  return data as SubmitFeedbackResult;
}

export const FEEDBACK_ANSWER_ERROR_MESSAGES = {
  required: tr("Please answer this required question."),
  other_text_required: tr("Please specify your answer for \"Other\"."),
  other_text_too_long: tr("Keep this answer within 300 characters."),
  text_too_long: tr("Your answer exceeds the maximum allowed characters."),
  invalid_option: tr("Please choose a valid option."),
  invalid_number: tr("Please choose a valid rating."),
  file_too_large: tr("File exceeds the 5 MB size limit."),
  file_type_not_allowed: tr("This file type is not allowed for this question."),
  invalid_file: tr("Please select a valid, non-empty file."),
} as const;

export async function uploadFeedbackFile(
  userId: string,
  submissionKey: string,
  questionId: string,
  file: File,
  config?: FeedbackQuestionConfig,
): Promise<UploadedFeedbackFile> {
  const check = validateSelectedFeedbackFile(file, config);
  if (!check.ok) {
    throw new Error(`feedback_validation_failed:${check.code}`);
  }
  const safeName = sanitizeFeedbackFilename(file.name);
  const storagePath = `${userId}/${submissionKey}/${questionId}/${Date.now()}-${safeName}`;
  const { error } = await supabase.storage
    .from(FEEDBACK_UPLOAD_BUCKET)
    .upload(storagePath, file, {
      contentType: check.mimeType,
      upsert: false,
    });
  if (error) throw error;
  return {
    storage_path: storagePath,
    file_name: file.name,
    mime_type: check.mimeType,
    size_bytes: file.size,
  };
}

export async function getMyFeedbackFileSignedUrl(storagePath: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(FEEDBACK_UPLOAD_BUCKET)
    .createSignedUrl(storagePath, 300);
  if (error) throw error;
  if (!data?.signedUrl) throw new Error(t("Could not generate a link for this file."));
  return data.signedUrl;
}

export async function listMyFeedbackSubmissions(): Promise<FeedbackSubmissionSummary[]> {
  const { data, error } = await supabase
    .from("feedback_submissions")
    .select(
      "id, form_id, user_id, submitter_email, submitter_name, customer_context, form_snapshot, answer_count, question_count, created_at",
    )
    .order("created_at", { ascending: false })
    .order("id", { ascending: false });
  if (error) throw error;
  return (data ?? []) as FeedbackSubmissionSummary[];
}

export async function getMyFeedbackSubmissionAnswers(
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
