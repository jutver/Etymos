import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpcMock, fromMock, storageFromMock, createSignedUrlMock } = vi.hoisted(() => {
  const createSignedUrlMock = vi.fn();
  return {
    rpcMock: vi.fn(),
    fromMock: vi.fn(),
    createSignedUrlMock,
    storageFromMock: vi.fn(() => ({ createSignedUrl: createSignedUrlMock })),
  };
});

vi.mock("@etymos/shared", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@etymos/shared")>();
  return {
    ...actual,
    supabase: {
      rpc: rpcMock,
      from: fromMock,
      storage: {
        from: storageFromMock,
      },
    },
  };
});

import { describeAction, type AdminActionEntry } from "./adminActionLogQueries";
import {
  exportAdminFeedbackCsv,
  friendlyFeedbackAdminError,
  getFeedbackFileSignedUrl,
  saveAdminFeedbackForm,
  listAdminFeedbackForms,
  getAdminFeedbackSummary,
} from "./feedbackQueries";

function makeExportRow(id: string) {
  return {
    id,
    user_id: "u1",
    submitter_email: `${id}@example.com`,
    submitter_name: "User",
    customer_context: {
      effective_plan: "free" as const,
      purchased_pack: false,
      spent_pack: false,
      paying_customer: false,
    },
    form_snapshot: { id: 2, title: "Survey", title_vi: "", description: "", description_vi: "" },
    form_id: 2,
    answer_count: 1,
    question_count: 1,
    created_at: "2026-12-03T00:00:00Z",
    answers: [
      {
        id: `ans-${id}`,
        submission_id: id,
        question_id: "q1",
        sort_order: 0,
        question_type: "short_answer" as const,
        question_snapshot: {
          prompt: "Feedback",
          prompt_vi: "Góp ý",
          description: "",
          description_vi: "",
          required: false,
          config: { max_length: 300 },
        },
        answer_value: { text: `note-${id}` },
        is_answered: true,
        created_at: "2026-12-03T00:00:00Z",
      },
    ],
  };
}

describe("admin feedbackQueries & audit labels", () => {
  beforeEach(() => {
    rpcMock.mockReset();
    fromMock.mockReset();
    storageFromMock.mockClear();
    createSignedUrlMock.mockReset();
  });

  it("maps structured RPC validation errors into readable messages", () => {
    expect(friendlyFeedbackAdminError(new Error("feedback_empty_cannot_publish"))).toContain(
      "Add at least one valid question",
    );
    expect(friendlyFeedbackAdminError(new Error("feedback_invalid_question:1:options_min_two"))).toContain(
      "Question 2",
    );
    expect(friendlyFeedbackAdminError(new Error("feedback_invalid_form:window_invalid"))).toContain(
      "Close time must be after open time",
    );
    expect(
      friendlyFeedbackAdminError(new Error("feedback_invalid_question:0:file_max_size_invalid")),
    ).toContain("5 MB");
    expect(
      friendlyFeedbackAdminError(new Error("feedback_invalid_question:2:file_categories_invalid")),
    ).toContain("Question 3");
    expect(friendlyFeedbackAdminError(new Error("feedback_form_has_submissions"))).toContain(
      "Archive",
    );
    expect(friendlyFeedbackAdminError(new Error("feedback_invalid_form:audience_empty_target"))).toContain(
      "Form target audience",
    );
    expect(
      friendlyFeedbackAdminError({
        code: "P0001",
        message: "feedback_invalid_form:window_invalid",
        details: null,
        hint: null,
      }),
    ).toContain("Close time must be after open time");
    expect(
      friendlyFeedbackAdminError({
        code: "23514",
        message: 'new row for relation "feedback_form_config" violates check constraint "feedback_form_config_id_check"',
        details: null,
        hint: null,
      }),
    ).toContain("feedback_form_config_id_check");
  });

  it("saves schedule window, form audience, and single-submission limit via admin_save_feedback_form", async () => {
    rpcMock.mockResolvedValueOnce({
      data: {
        form: {
          id: 2,
          title: "Survey",
          title_vi: "",
          description: "",
          description_vi: "",
          is_visible: true,
          is_archived: false,
          sort_order: 0,
          opens_at: "2026-12-04T01:00:00.000Z",
          closes_at: "2026-12-10T01:00:00.000Z",
          allow_multiple_submissions: false,
          audience_mode: "targeted",
          audience_plans: ["student"],
          audience_segments: [],
          audience_emails: [],
          updated_at: "2026-12-03T15:00:00.000Z",
        },
        questions: [],
        total_submissions: 0,
        question_response_counts: {},
      },
      error: null,
    });

    await saveAdminFeedbackForm(2, {
      title: "Survey",
      title_vi: "",
      description: "",
      description_vi: "",
      is_visible: true,
      opens_at: "2026-12-04T01:00:00.000Z",
      closes_at: "2026-12-10T01:00:00.000Z",
      allow_multiple_submissions: false,
      audience_mode: "targeted",
      audience_plans: ["student"],
      audience_segments: [],
      audience_emails: [],
      questions: [],
    });

    expect(rpcMock).toHaveBeenCalledWith(
      "admin_save_feedback_form",
      expect.objectContaining({
        p_form_id: 2,
        p_opens_at: "2026-12-04T01:00:00.000Z",
        p_closes_at: "2026-12-10T01:00:00.000Z",
        p_allow_multiple_submissions: false,
        p_audience_mode: "targeted",
        p_audience_plans: ["student"],
      }),
    );
  });

  it("forwards formId to list/get/summary/export RPCs", async () => {
    rpcMock.mockResolvedValueOnce({ data: { forms: [] }, error: null });
    await listAdminFeedbackForms();
    expect(rpcMock).toHaveBeenCalledWith("admin_list_feedback_forms", { p_include_archived: true });

    rpcMock.mockResolvedValueOnce({ data: { total_submissions: 0, unique_respondents: 0, questions: [] }, error: null });
    await getAdminFeedbackSummary(3, { from: "", to: "", search: "" });
    expect(rpcMock).toHaveBeenCalledWith(
      "admin_feedback_summary",
      expect.objectContaining({ p_form_id: 3 }),
    );
  });

  it("creates 5-minute signed download URLs for uploaded feedback files", async () => {
    createSignedUrlMock.mockResolvedValueOnce({
      data: { signedUrl: "https://storage.example/signed/report.pdf" },
      error: null,
    });

    const url = await getFeedbackFileSignedUrl("u1/sub-key/q1/1700000-report.pdf");
    expect(storageFromMock).toHaveBeenCalledWith("feedback-uploads");
    expect(createSignedUrlMock).toHaveBeenCalledWith("u1/sub-key/q1/1700000-report.pdf", 300);
    expect(url).toBe("https://storage.example/signed/report.pdf");
  });

  it("paginates admin_feedback_export_batch cleanly across batches", async () => {
    rpcMock
      .mockResolvedValueOnce({
        data: { total: 2, rows: [makeExportRow("s1")] },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { total: 2, rows: [makeExportRow("s2")] },
        error: null,
      });

    const csv = await exportAdminFeedbackCsv(2, { from: "2026-12-01", to: "2026-12-03", search: "" }, "en");
    expect(rpcMock).toHaveBeenCalledTimes(2);
    expect(rpcMock).toHaveBeenNthCalledWith(
      1,
      "admin_feedback_export_batch",
      expect.objectContaining({ p_form_id: 2, p_limit: 100, p_offset: 0 }),
    );
    expect(rpcMock).toHaveBeenNthCalledWith(
      2,
      "admin_feedback_export_batch",
      expect.objectContaining({ p_form_id: 2, p_limit: 100, p_offset: 1 }),
    );
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("note-s1");
    expect(csv).toContain("note-s2");
  });

  it("describes feedback form and question audit actions", () => {
    const entry = (action: string): AdminActionEntry => ({
      id: 1,
      created_at: "2026-12-03T00:00:00Z",
      actor_id: "a",
      actor_email: "admin@etymos.site",
      source: "portal",
      action,
      target_table: action.split(".")[0]!,
      target_id: "1",
      target_user_id: null,
      summary: "Share your feedback",
      changes: {},
      metadata: {},
    });

    expect(describeAction(entry("feedback_form_config.update"))).toBe("Changed feedback form");
    expect(describeAction(entry("feedback_questions.insert"))).toBe("Created feedback question");
  });
});
