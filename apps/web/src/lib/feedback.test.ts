import { describe, expect, it } from "vitest";
import {
  FEEDBACK_FILE_MAX_BYTES,
  buildFeedbackCsv,
  computeFeedbackWindowStatus,
  defaultConfigForQuestionType,
  formatAnswerForDisplay,
  formatFileSize,
  matchesFormAndQuestionsAudience,
  matchesQuestionAudience,
  pickBilingual,
  sanitizeFeedbackFilename,
  validateAdminFeedbackForm,
  validateSelectedFeedbackFile,
  validateUserFeedbackAnswers,
  type AdminFeedbackExportRow,
  type AdminFeedbackQuestion,
  type FeedbackAudienceRule,
  type FeedbackQuestionPublic,
} from "@etymos/shared";
import { friendlyFeedbackWebError } from "./feedbackQueries";

function makeAdminQ(over: Partial<AdminFeedbackQuestion> = {}): AdminFeedbackQuestion {
  return {
    id: "q1",
    question_type: "multiple_choice",
    prompt: "How useful was this?",
    prompt_vi: "Hữu ích không?",
    description: "",
    description_vi: "",
    required: true,
    sort_order: 0,
    config: {
      options: [
        { id: "opt1", label: "Great", label_vi: "Tuyệt" },
        { id: "opt2", label: "Okay", label_vi: "Ổn" },
      ],
      allow_other: true,
    },
    audience_mode: "all",
    audience_plans: [],
    audience_segments: [],
    audience_emails: [],
    ...over,
  };
}

function makePublicQ(over: Partial<FeedbackQuestionPublic> = {}): FeedbackQuestionPublic {
  const base = makeAdminQ();
  return {
    id: base.id,
    question_type: base.question_type,
    prompt: base.prompt,
    prompt_vi: base.prompt_vi,
    description: base.description,
    description_vi: base.description_vi,
    required: base.required,
    sort_order: base.sort_order,
    config: base.config,
    ...over,
  };
}

describe("pickBilingual", () => {
  it("picks preferred language and falls back cleanly", () => {
    expect(pickBilingual("Hello", "Xin chào", "en")).toBe("Hello");
    expect(pickBilingual("Hello", "Xin chào", "vi")).toBe("Xin chào");
    expect(pickBilingual("   ", "Chỉ có tiếng Việt", "en")).toBe("Chỉ có tiếng Việt");
    expect(pickBilingual("English only", "", "vi")).toBe("English only");
    expect(pickBilingual("", " ", "vi")).toBe("");
  });
});

describe("matchesQuestionAudience", () => {
  const freeUser = {
    effective_plan: "free" as const,
    purchased_pack: false,
    spent_pack: false,
    paying_customer: false,
    email: "Free.User@Example.com",
  };
  const packSpender = {
    effective_plan: "free" as const,
    purchased_pack: true,
    spent_pack: true,
    paying_customer: true,
    email: "spender@example.com",
  };

  it("matches everyone when audience_mode is all", () => {
    const q = makeAdminQ({ audience_mode: "all" });
    expect(matchesQuestionAudience(q, freeUser)).toBe(true);
    expect(matchesQuestionAudience(q, packSpender)).toBe(true);
  });

  it("matches plan tiers, bundle purchase/spend, paying/non-paying, and case-insensitive emails via OR", () => {
    const qSpent = makeAdminQ({ audience_mode: "targeted", audience_segments: ["spent_pack"] });
    expect(matchesQuestionAudience(qSpent, freeUser)).toBe(false);
    expect(matchesQuestionAudience(qSpent, packSpender)).toBe(true);

    const qNonPaying = makeAdminQ({ audience_mode: "targeted", audience_segments: ["non_paying"] });
    expect(matchesQuestionAudience(qNonPaying, freeUser)).toBe(true);
    expect(matchesQuestionAudience(qNonPaying, packSpender)).toBe(false);

    const qEmail = makeAdminQ({ audience_mode: "targeted", audience_emails: ["free.user@example.com"] });
    expect(matchesQuestionAudience(qEmail, freeUser)).toBe(true);
    expect(matchesQuestionAudience(qEmail, packSpender)).toBe(false);

    const qUnion = makeAdminQ({
      audience_mode: "targeted",
      audience_plans: ["professional"],
      audience_segments: ["purchased_pack"],
    });
    expect(matchesQuestionAudience(qUnion, packSpender)).toBe(true);
    expect(matchesQuestionAudience(qUnion, freeUser)).toBe(false);
  });
});

describe("validateAdminFeedbackForm", () => {
  it("validates form title, empty visibility publish, options, scales, stars, and targeted audiences", () => {
    const baseForm = { title: "Survey", title_vi: "", description: "", description_vi: "", is_visible: true };
    expect(validateAdminFeedbackForm(baseForm, [makeAdminQ()])).toEqual([]);

    const emptyPublish = validateAdminFeedbackForm(baseForm, []);
    expect(emptyPublish.map((e) => e.code)).toContain("publish_requires_question");

    const badQ = makeAdminQ({
      prompt: "",
      prompt_vi: "",
      question_type: "linear_scale",
      config: { min: 1, max: 1 },
      audience_mode: "targeted",
      audience_plans: [],
      audience_segments: [],
      audience_emails: [],
    });
    const errs = validateAdminFeedbackForm({ ...baseForm, title: " ", is_visible: false }, [badQ]);
    expect(errs.map((e) => e.code)).toEqual([
      "form_title_required",
      "question_prompt_required",
      "scale_bounds_invalid",
      "audience_empty_target",
    ]);

    const badOpts = makeAdminQ({
      config: { options: [{ id: "o1", label: "Only one", label_vi: "" }], allow_other: false },
    });
    expect(validateAdminFeedbackForm(baseForm, [badOpts]).map((e) => e.code)).toContain("options_min_two");
  });

  it("provides valid defaults for every question type", () => {
    const cfg = defaultConfigForQuestionType("star_rating");
    expect(cfg.max).toBe(5);

    const fileCfg = defaultConfigForQuestionType("file_upload");
    expect(fileCfg.max_size_bytes).toBe(FEEDBACK_FILE_MAX_BYTES);
    expect(fileCfg.allowed_categories).toEqual([]);
  });

  it("rejects invalid file_upload admin config", () => {
    const baseForm = { title: "Survey", title_vi: "", description: "", description_vi: "", is_visible: true };
    const oversized = makeAdminQ({
      question_type: "file_upload",
      config: { max_size_bytes: FEEDBACK_FILE_MAX_BYTES + 1, allowed_categories: [] },
    });
    expect(validateAdminFeedbackForm(baseForm, [oversized]).map((e) => e.code)).toContain(
      "file_max_size_invalid",
    );

    const badCat = makeAdminQ({
      question_type: "file_upload",
      config: {
        max_size_bytes: FEEDBACK_FILE_MAX_BYTES,
        allowed_categories: ["executable" as never],
      },
    });
    expect(validateAdminFeedbackForm(baseForm, [badCat]).map((e) => e.code)).toContain(
      "file_categories_invalid",
    );
  });

  it("validates schedule windows and computes open/not_open_yet/closed states", () => {
    const tOpen = "2026-12-03T10:00:00.000Z";
    const tClose = "2026-12-03T18:00:00.000Z";
    expect(computeFeedbackWindowStatus(null, null, Date.parse("2026-12-03T12:00:00.000Z"))).toBe("open");
    expect(computeFeedbackWindowStatus(tOpen, tClose, Date.parse("2026-12-03T09:59:59.000Z"))).toBe(
      "not_open_yet",
    );
    expect(computeFeedbackWindowStatus(tOpen, tClose, Date.parse("2026-12-03T12:00:00.000Z"))).toBe("open");
    expect(computeFeedbackWindowStatus(tOpen, tClose, Date.parse("2026-12-03T18:00:01.000Z"))).toBe("closed");

    const baseForm = {
      title: "Survey",
      title_vi: "",
      description: "",
      description_vi: "",
      is_visible: true,
      allow_multiple_submissions: false,
    };
    expect(
      validateAdminFeedbackForm(
        { ...baseForm, opens_at: tClose, closes_at: tOpen },
        [makeAdminQ()],
      ).map((e) => e.code),
    ).toContain("schedule_window_invalid");
    expect(
      validateAdminFeedbackForm(
        { ...baseForm, opens_at: tOpen, closes_at: tClose },
        [makeAdminQ()],
      ),
    ).toEqual([]);
  });
});

describe("file_upload validation & helpers", () => {
  it("enforces 5 MB ceiling and blocks active/disallowed file types", () => {
    expect(
      validateSelectedFeedbackFile({
        name: "report.pdf",
        type: "application/pdf",
        size: FEEDBACK_FILE_MAX_BYTES,
      }),
    ).toEqual({ ok: true, mimeType: "application/pdf" });

    expect(
      validateSelectedFeedbackFile({
        name: "too-big.pdf",
        type: "application/pdf",
        size: FEEDBACK_FILE_MAX_BYTES + 1,
      }),
    ).toEqual({ ok: false, code: "file_too_large" });

    expect(
      validateSelectedFeedbackFile({
        name: "empty.pdf",
        type: "application/pdf",
        size: 0,
      }),
    ).toEqual({ ok: false, code: "invalid_file" });

    expect(
      validateSelectedFeedbackFile({
        name: "evil.html",
        type: "text/html",
        size: 1024,
      }),
    ).toEqual({ ok: false, code: "file_type_not_allowed" });

    expect(
      validateSelectedFeedbackFile({
        name: "spoofed.pdf",
        type: "text/html",
        size: 1024,
      }),
    ).toEqual({ ok: false, code: "file_type_not_allowed" });

    expect(
      validateSelectedFeedbackFile({
        name: "icon.svg",
        type: "image/svg+xml",
        size: 512,
      }),
    ).toEqual({ ok: false, code: "file_type_not_allowed" });

    // Infers safe MIME when browser omits type for known extension.
    expect(
      validateSelectedFeedbackFile({
        name: "thesis.docx",
        type: "",
        size: 2048,
      }),
    ).toEqual({
      ok: true,
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });

    // Respects category restrictions.
    expect(
      validateSelectedFeedbackFile(
        { name: "photo.png", type: "image/png", size: 2048 },
        { max_size_bytes: FEEDBACK_FILE_MAX_BYTES, allowed_categories: ["pdf"] },
      ),
    ).toEqual({ ok: false, code: "file_type_not_allowed" });
    expect(
      validateSelectedFeedbackFile(
        { name: "form.pdf", type: "application/pdf", size: 2048 },
        { max_size_bytes: FEEDBACK_FILE_MAX_BYTES, allowed_categories: ["pdf"] },
      ),
    ).toEqual({ ok: true, mimeType: "application/pdf" });
  });

  it("sanitizes Vietnamese filenames and formats file sizes", () => {
    expect(sanitizeFeedbackFilename("Báo cáo tốt nghiệp (2026)!.pdf")).toBe(
      "Bao_cao_tot_nghiep_2026.pdf",
    );
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(1536)).toBe("1.5 KB");
    expect(formatFileSize(FEEDBACK_FILE_MAX_BYTES)).toBe("5.00 MB");
  });
});

describe("validateUserFeedbackAnswers", () => {
  it("validates required visible questions, Other write-ins, and length limits", () => {
    const questions: FeedbackQuestionPublic[] = [
      makePublicQ({ id: "q_mc", required: true }),
      makePublicQ({
        id: "q_short",
        question_type: "short_answer",
        required: false,
        config: { max_length: 300 },
      }),
      makePublicQ({
        id: "q_scale",
        question_type: "linear_scale",
        required: true,
        config: { min: 1, max: 5 },
      }),
    ];

    expect(
      validateUserFeedbackAnswers(questions, {
        q_mc: { other_selected: true, other_text: "  " },
        q_short: { text: "a".repeat(301) },
        q_scale: { number: 6 },
      }),
    ).toEqual({
      q_mc: "other_text_required",
      q_short: "text_too_long",
      q_scale: "invalid_number",
    });

    expect(
      validateUserFeedbackAnswers(questions, {
        q_mc: { option_id: "opt1" },
        q_short: { text: "Looks great" },
        q_scale: { number: 5 },
      }),
    ).toEqual({});
  });

  it("validates required and size-limited file_upload answers", () => {
    const questions: FeedbackQuestionPublic[] = [
      makePublicQ({
        id: "q_file",
        question_type: "file_upload",
        required: true,
        config: { max_size_bytes: FEEDBACK_FILE_MAX_BYTES, allowed_categories: ["pdf"] },
      }),
    ];
    expect(validateUserFeedbackAnswers(questions, {})).toEqual({ q_file: "required" });
    expect(
      validateUserFeedbackAnswers(questions, {
        q_file: {
          file_name: "big.pdf",
          mime_type: "application/pdf",
          size_bytes: FEEDBACK_FILE_MAX_BYTES + 1,
        },
      }),
    ).toEqual({ q_file: "file_too_large" });
    expect(
      validateUserFeedbackAnswers(questions, {
        q_file: {
          file_name: "pic.png",
          mime_type: "image/png",
          size_bytes: 1024,
        },
      }),
    ).toEqual({ q_file: "file_type_not_allowed" });
    expect(
      validateUserFeedbackAnswers(questions, {
        q_file: {
          file_name: "ok.pdf",
          mime_type: "application/pdf",
          size_bytes: 1024,
        },
      }),
    ).toEqual({});
  });
});

describe("formatAnswerForDisplay & buildFeedbackCsv", () => {
  it("formats answers in EN/VI and builds formula-safe UTF-8 BOM CSV", () => {
    const row: AdminFeedbackExportRow = {
      id: "sub-1",
      form_id: 1,
      user_id: "user-1",
      submitter_email: "alice@example.com",
      submitter_name: "=Alice",
      customer_context: {
        effective_plan: "student",
        purchased_pack: true,
        spent_pack: false,
        paying_customer: true,
      },
      form_snapshot: { title: "Survey", title_vi: "Khảo sát", description: "", description_vi: "" },
      answer_count: 2,
      question_count: 2,
      created_at: "2026-12-03T10:00:00Z",
      answers: [
        {
          id: "a1",
          submission_id: "sub-1",
          question_id: "q1",
          sort_order: 0,
          question_type: "checkboxes",
          question_snapshot: {
            prompt: "Features used",
            prompt_vi: "Tính năng đã dùng",
            description: "",
            description_vi: "",
            required: true,
            config: {},
          },
          answer_value: {
            option_ids: ["o1"],
            options: [{ id: "o1", label: "Paraphrase check", label_vi: "Kiểm tra diễn ý" }],
            other_selected: true,
            other_text: "PDF export",
          },
          is_answered: true,
          created_at: "2026-12-03T10:00:00Z",
        },
        {
          id: "a2",
          submission_id: "sub-1",
          question_id: "q2",
          sort_order: 1,
          question_type: "star_rating",
          question_snapshot: {
            prompt: "Rating",
            prompt_vi: "Đánh giá",
            description: "",
            description_vi: "",
            required: false,
            config: { max: 5 },
          },
          answer_value: { number: 4 },
          is_answered: true,
          created_at: "2026-12-03T10:00:00Z",
        },
        {
          id: "a3",
          submission_id: "sub-1",
          question_id: "q3",
          sort_order: 2,
          question_type: "file_upload",
          question_snapshot: {
            prompt: "Screenshot",
            prompt_vi: "Ảnh chụp màn hình",
            description: "",
            description_vi: "",
            required: false,
            config: { max_size_bytes: FEEDBACK_FILE_MAX_BYTES, allowed_categories: [] },
          },
          answer_value: {
            storage_path: "user-1/key/q3/screen.png",
            file_name: "screen.png",
            mime_type: "image/png",
            size_bytes: 2048,
          },
          is_answered: true,
          created_at: "2026-12-03T10:00:00Z",
        },
      ],
    };

    expect(formatAnswerForDisplay(row.answers[0]!, "vi")).toBe("Kiểm tra diễn ý, Khác: PDF export");
    expect(formatAnswerForDisplay(row.answers[1]!, "en")).toBe("4/5");
    expect(formatAnswerForDisplay(row.answers[2]!, "en")).toBe("screen.png (2.0 KB)");

    const csv = buildFeedbackCsv([row], "en");
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("'=Alice");
    expect(csv).toContain('"Paraphrase check, Other: PDF export"');
    expect(csv).toContain("4/5");
    expect(csv).toContain("screen.png (2.0 KB)");
  });

  it("maps web submission errors cleanly", () => {
    expect(friendlyFeedbackWebError(new Error("feedback_unavailable"))).toContain("unavailable");
    expect(friendlyFeedbackWebError(new Error("feedback_not_open_yet"))).toContain("not open");
    expect(friendlyFeedbackWebError(new Error("feedback_closed"))).toContain("closed");
    expect(friendlyFeedbackWebError(new Error("feedback_already_submitted"))).toContain("one submission");
    expect(friendlyFeedbackWebError(new Error("feedback_validation_failed:file_too_large"))).toContain(
      "5 MB",
    );
    expect(
      friendlyFeedbackWebError(new Error("feedback_validation_failed:file_type_not_allowed")),
    ).toContain("not supported");
    expect(
      friendlyFeedbackWebError({
        code: "P0001",
        message: "feedback_already_submitted",
        details: null,
        hint: null,
      }),
    ).toContain("one submission");
  });

  it("evaluates form-level and per-question audience gating together", () => {
    const payingUser = {
      email: "student@example.com",
      effective_plan: "student" as const,
      purchased_pack: true,
      spent_pack: false,
      paying_customer: true,
    };

    const formRuleTargetedStudents: FeedbackAudienceRule = {
      audience_mode: "targeted",
      audience_plans: ["student"],
      audience_segments: [],
      audience_emails: [],
    };
    const formRuleTargetedPro: FeedbackAudienceRule = {
      audience_mode: "targeted",
      audience_plans: ["professional"],
      audience_segments: [],
      audience_emails: [],
    };
    const qAll: FeedbackQuestionPublic & FeedbackAudienceRule = {
      id: "q-1",
      question_type: "short_answer",
      prompt: "General feedback",
      prompt_vi: "",
      description: "",
      description_vi: "",
      required: true,
      sort_order: 0,
      config: {},
      audience_mode: "all",
      audience_plans: [],
      audience_segments: [],
      audience_emails: [],
    };
    const qNonPayingOnly: FeedbackQuestionPublic & FeedbackAudienceRule = {
      id: "q-2",
      question_type: "short_answer",
      prompt: "Why haven't you upgraded?",
      prompt_vi: "",
      description: "",
      description_vi: "",
      required: false,
      sort_order: 1,
      config: {},
      audience_mode: "targeted",
      audience_plans: [],
      audience_segments: ["non_paying"],
      audience_emails: [],
    };

    const matched = matchesFormAndQuestionsAudience(
      formRuleTargetedStudents,
      [qAll, qNonPayingOnly],
      payingUser,
    );
    expect(matched.formMatches).toBe(true);
    expect(matched.questions.map((q) => q.id)).toEqual(["q-1"]);

    expect(
      matchesFormAndQuestionsAudience(formRuleTargetedPro, [qAll, qNonPayingOnly], payingUser),
    ).toEqual({ formMatches: false, questions: [] });

    expect(
      matchesFormAndQuestionsAudience(formRuleTargetedStudents, [qNonPayingOnly], payingUser),
    ).toEqual({ formMatches: true, questions: [] });
  });
});
