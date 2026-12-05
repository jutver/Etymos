import { describe, expect, it } from "vitest";
import readXlsxFile from "read-excel-file/node";
import writeXlsxFile from "write-excel-file/node";
import {
  FEEDBACK_XLSX_QUESTION_COLUMNS,
  FEEDBACK_XLSX_SHEET_GUIDE,
  FEEDBACK_XLSX_SHEET_QUESTIONS,
  FEEDBACK_XLSX_SHEET_SETTINGS,
  buildFeedbackFormWorkbookData,
  buildFeedbackTemplateWorkbookData,
  parseFeedbackWorkbookSheets,
  type AdminFeedbackQuestion,
  type FeedbackFormConfig,
  type RawWorkbookSheet,
} from "@etymos/shared";
import { toWriteExcelSheets } from "./feedbackXlsxIO";

function makeQuestionsSheet(rows: unknown[][]): RawWorkbookSheet {
  return {
    name: FEEDBACK_XLSX_SHEET_QUESTIONS,
    rows: [
      [...FEEDBACK_XLSX_QUESTION_COLUMNS],
      ...(rows as RawWorkbookSheet["rows"]),
    ],
  };
}

function fullQuestionRow(overrides: Partial<Record<(typeof FEEDBACK_XLSX_QUESTION_COLUMNS)[number], unknown>>) {
  const row: Record<string, unknown> = {
    question_type: "short_answer",
    required: "no",
    prompt_en: "Sample prompt",
    prompt_vi: "",
    description_en: "",
    description_vi: "",
    options_en: "",
    options_vi: "",
    allow_other: "no",
    scale_min: "",
    scale_max: "",
    scale_min_label_en: "",
    scale_min_label_vi: "",
    scale_max_label_en: "",
    scale_max_label_vi: "",
    file_categories: "",
    audience_mode: "all",
    audience_plans: "",
    audience_segments: "",
    audience_emails: "",
    ...overrides,
  };
  return FEEDBACK_XLSX_QUESTION_COLUMNS.map((col) => row[col]);
}

describe("feedbackXlsx parser & round-trip", () => {
  it("parses all 8 question types, bilingual fields, and form settings", () => {
    const sheets: RawWorkbookSheet[] = [
      {
        name: FEEDBACK_XLSX_SHEET_SETTINGS,
        rows: [
          ["Setting", "Value", "Notes"],
          ["title_en", "Q4 Product Pulse", ""],
          ["title_vi", "Khảo sát Quý 4", ""],
          ["description_en", "Tell us what worked best.", ""],
          ["description_vi", "Chia sẻ điều bạn thấy hữu ích nhất.", ""],
          ["opens_at", "2026-12-01 09:00", ""],
          ["closes_at", "2026-12-31 23:59", ""],
          ["allow_multiple_submissions", "no", ""],
          ["audience_mode", "targeted", ""],
          ["audience_plans", "student, professional", ""],
          ["audience_segments", "paying_customer", ""],
          ["audience_emails", "vip@etymos.edu", ""],
        ],
      },
      makeQuestionsSheet([
        fullQuestionRow({
          question_type: "multiple_choice",
          required: "yes",
          prompt_en: "Main workflow?",
          prompt_vi: "Quy trình chính?",
          options_en: "Research | Essay | Review",
          options_vi: "Nghiên cứu | Tiểu luận | Đánh giá",
          allow_other: "yes",
        }),
        fullQuestionRow({
          question_type: "checkboxes",
          prompt_en: "Used tools",
          options_en: "Similarity | AI Check",
          allow_other: "true",
        }),
        fullQuestionRow({
          question_type: "dropdown",
          prompt_en: "Department",
          options_en: "Engineering | Business",
          allow_other: "yes", // emits dropdown_other_ignored warning
        }),
        fullQuestionRow({
          question_type: "short_answer",
          prompt_en: "One word?",
        }),
        fullQuestionRow({
          question_type: "paragraph",
          prompt_vi: "Chi tiết thêm",
          prompt_en: "",
        }),
        fullQuestionRow({
          question_type: "linear_scale",
          prompt_en: "NPS",
          scale_min: 0,
          scale_max: 10,
          scale_min_label_en: "Low",
          scale_max_label_en: "High",
        }),
        fullQuestionRow({
          question_type: "star_rating",
          prompt_en: "Stars",
          scale_max: 5,
        }),
        fullQuestionRow({
          question_type: "file_upload",
          prompt_en: "Screenshot",
          file_categories: "image, pdf",
          audience_mode: "targeted",
          audience_emails: "tester@example.com",
        }),
      ]),
    ];

    const result = parseFeedbackWorkbookSheets(sheets);
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.hasFormSettings).toBe(true);
    expect(result.formSettings).toMatchObject({
      title: "Q4 Product Pulse",
      title_vi: "Khảo sát Quý 4",
      allow_multiple_submissions: false,
      audience_mode: "targeted",
      audience_plans: ["student", "professional"],
      audience_segments: ["paying_customer"],
      audience_emails: ["vip@etymos.edu"],
    });
    expect(result.questions.map((q) => q.question_type)).toEqual([
      "multiple_choice",
      "checkboxes",
      "dropdown",
      "short_answer",
      "paragraph",
      "linear_scale",
      "star_rating",
      "file_upload",
    ]);
    expect(result.questions[0]?.config.allow_other).toBe(true);
    expect(result.questions[0]?.config.options).toHaveLength(3);
    expect(result.questions[2]?.config.allow_other).toBe(false);
    expect(result.warnings.some((w) => w.code === "dropdown_other_ignored")).toBe(true);
    expect(result.questions[7]?.config.allowed_categories).toEqual(["image", "pdf"]);
    expect(result.questions[7]?.audience_emails).toEqual(["tester@example.com"]);
  });

  it("reports structured validation errors across sheets, rows, and columns", () => {
    const sheets: RawWorkbookSheet[] = [
      {
        name: FEEDBACK_XLSX_SHEET_SETTINGS,
        rows: [
          ["Setting", "Value"],
          ["opens_at", "2026-12-10 10:00"],
          ["closes_at", "2026-12-01 10:00"],
          ["audience_mode", "targeted"],
        ],
      },
      makeQuestionsSheet([
        fullQuestionRow({
          question_type: "multiple_choice",
          prompt_en: "Pick one",
          options_en: "A | B",
          options_vi: "A",
        }),
        fullQuestionRow({
          question_type: "star_rating",
          prompt_en: "Rate",
          scale_max: 2,
        }),
        fullQuestionRow({
          question_type: "file_upload",
          prompt_en: "Attach",
          file_categories: "exe",
        }),
      ]),
    ];

    const result = parseFeedbackWorkbookSheets(sheets);
    expect(result.ok).toBe(false);
    const codes = result.errors.map((e) => e.code);
    expect(codes).toContain("window_invalid");
    expect(codes).toContain("audience_empty_target");
    expect(codes).toContain("options_count_mismatch");
    expect(codes).toContain("invalid_star_max");
    expect(codes).toContain("invalid_file_categories");
  });

  it("enforces the 100-question combined limit in append mode while allowing replace", () => {
    const sheets = [
      makeQuestionsSheet([
        fullQuestionRow({ prompt_en: "Q1" }),
        fullQuestionRow({ prompt_en: "Q2" }),
      ]),
    ];

    const appendBlocked = parseFeedbackWorkbookSheets(sheets, {
      existingQuestionCount: 99,
      importMode: "append",
    });
    expect(appendBlocked.ok).toBe(false);
    expect(appendBlocked.errors.some((e) => e.code === "too_many_questions")).toBe(true);

    const replaceOk = parseFeedbackWorkbookSheets(sheets, {
      existingQuestionCount: 99,
      importMode: "replace",
    });
    expect(replaceOk.ok).toBe(true);
  });

  it("warns on extra columns, skipped blank rows, and filename title fallback", () => {
    const sheets: RawWorkbookSheet[] = [
      {
        name: FEEDBACK_XLSX_SHEET_QUESTIONS,
        rows: [
          ["question_type", "prompt_en", "prompt_vi", "notes_extra"],
          ["short_answer", "What should we improve?", "", "ignore me"],
          ["", "", "", ""],
          ["short_answer", "Anything else?", "", ""],
        ],
      },
    ];
    const result = parseFeedbackWorkbookSheets(sheets, {
      fallbackTitleFromFilename: "sprint-retro-2026",
    });
    expect(result.ok).toBe(true);
    expect(result.questions).toHaveLength(2);
    expect(result.formSettings.title).toBe("sprint-retro-2026");
    expect(result.warnings.map((w) => w.code)).toEqual([
      "fallback_title_from_filename",
      "extra_columns_ignored",
      "blank_rows_skipped",
    ]);
  });

  it("writes template .xlsx binary buffer and reads back all 3 sheets accurately", async () => {
    const templateSpecs = buildFeedbackTemplateWorkbookData();
    const buffer = await writeXlsxFile(toWriteExcelSheets(templateSpecs)).toBuffer();
    expect(buffer.byteLength).toBeGreaterThan(1000);

    const readBack = await readXlsxFile(buffer);
    expect(readBack.map((s) => s.sheet)).toEqual([
      FEEDBACK_XLSX_SHEET_SETTINGS,
      FEEDBACK_XLSX_SHEET_QUESTIONS,
      FEEDBACK_XLSX_SHEET_GUIDE,
    ]);

    const questionHeaders = (readBack[1]?.data[0] ?? []).map((cell) => String(cell ?? ""));
    expect(questionHeaders).toEqual([...FEEDBACK_XLSX_QUESTION_COLUMNS]);
  });

  it("round-trips a full 8-question bilingual form through binary .xlsx export and re-import", async () => {
    const form: Pick<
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
    > = {
      title: "Spring 2027 Deep Survey",
      title_vi: "Khảo sát chuyên sâu Mùa Xuân 2027",
      description: "Line one\nLine two",
      description_vi: "Dòng một\nDòng hai",
      opens_at: "2027-01-10T09:30:00.000Z",
      closes_at: "2027-02-10T17:00:00.000Z",
      allow_multiple_submissions: false,
      audience_mode: "targeted",
      audience_plans: ["student", "professional"],
      audience_segments: ["purchased_pack", "paying_customer"],
      audience_emails: ["lead@etymos.io"],
    };

    const questions: AdminFeedbackQuestion[] = [
      {
        id: "q1",
        question_type: "multiple_choice",
        prompt: "Primary role?",
        prompt_vi: "Vai trò chính?",
        description: "Pick closest match",
        description_vi: "Chọn phù hợp nhất",
        required: true,
        sort_order: 0,
        config: {
          options: [
            { id: "o1", label: "Student", label_vi: "Sinh viên" },
            { id: "o2", label: "Lecturer", label_vi: "Giảng viên" },
          ],
          allow_other: true,
        },
        audience_mode: "all",
        audience_plans: [],
        audience_segments: [],
        audience_emails: [],
      },
      {
        id: "q2",
        question_type: "checkboxes",
        prompt: "Features used",
        prompt_vi: "Tính năng đã dùng",
        description: "",
        description_vi: "",
        required: false,
        sort_order: 1,
        config: {
          options: [
            { id: "o1", label: "Plagiarism", label_vi: "Đạo văn" },
            { id: "o2", label: "AI Score", label_vi: "Điểm AI" },
          ],
          allow_other: false,
        },
        audience_mode: "all",
        audience_plans: [],
        audience_segments: [],
        audience_emails: [],
      },
      {
        id: "q3",
        question_type: "dropdown",
        prompt: "Region",
        prompt_vi: "Khu vực",
        description: "",
        description_vi: "",
        required: true,
        sort_order: 2,
        config: {
          options: [
            { id: "o1", label: "APAC", label_vi: "Châu Á - TBD" },
            { id: "o2", label: "EU", label_vi: "Châu Âu" },
          ],
          allow_other: false,
        },
        audience_mode: "all",
        audience_plans: [],
        audience_segments: [],
        audience_emails: [],
      },
      {
        id: "q4",
        question_type: "short_answer",
        prompt: "Headline summary",
        prompt_vi: "Tóm tắt ngắn",
        description: "",
        description_vi: "",
        required: false,
        sort_order: 3,
        config: { max_length: 200 },
        audience_mode: "all",
        audience_plans: [],
        audience_segments: [],
        audience_emails: [],
      },
      {
        id: "q5",
        question_type: "paragraph",
        prompt: "Detailed thoughts",
        prompt_vi: "Góp ý chi tiết",
        description: "",
        description_vi: "",
        required: false,
        sort_order: 4,
        config: { max_length: 2000 },
        audience_mode: "all",
        audience_plans: [],
        audience_segments: [],
        audience_emails: [],
      },
      {
        id: "q6",
        question_type: "linear_scale",
        prompt: "Recommend score",
        prompt_vi: "Mức độ giới thiệu",
        description: "",
        description_vi: "",
        required: true,
        sort_order: 5,
        config: {
          min: 1,
          max: 7,
          min_label: "Not likely",
          min_label_vi: "Không có khả năng",
          max_label: "Very likely",
          max_label_vi: "Rất có khả năng",
        },
        audience_mode: "all",
        audience_plans: [],
        audience_segments: [],
        audience_emails: [],
      },
      {
        id: "q7",
        question_type: "star_rating",
        prompt: "Overall quality",
        prompt_vi: "Chất lượng chung",
        description: "",
        description_vi: "",
        required: true,
        sort_order: 6,
        config: { min: 1, max: 5 },
        audience_mode: "all",
        audience_plans: [],
        audience_segments: [],
        audience_emails: [],
      },
      {
        id: "q8",
        question_type: "file_upload",
        prompt: "Attach screenshot or PDF",
        prompt_vi: "Đính kèm ảnh hoặc PDF",
        description: "",
        description_vi: "",
        required: false,
        sort_order: 7,
        config: { allowed_categories: ["pdf", "image"] },
        audience_mode: "targeted",
        audience_plans: ["professional"],
        audience_segments: ["spent_pack"],
        audience_emails: ["qa@etymos.io"],
      },
    ];

    const workbookSpecs = buildFeedbackFormWorkbookData(form, questions);
    const buffer = await writeXlsxFile(toWriteExcelSheets(workbookSpecs)).toBuffer();
    const sheetsFromDisk = await readXlsxFile(buffer);
    const rawSheets: RawWorkbookSheet[] = sheetsFromDisk.map((s) => ({
      name: s.sheet,
      rows: s.data,
    }));

    const reparsed = parseFeedbackWorkbookSheets(rawSheets);
    expect(reparsed.ok).toBe(true);
    expect(reparsed.errors).toEqual([]);
    expect(reparsed.formSettings).toMatchObject({
      title: form.title,
      title_vi: form.title_vi,
      description: form.description,
      description_vi: form.description_vi,
      allow_multiple_submissions: false,
      audience_mode: "targeted",
      audience_plans: form.audience_plans,
      audience_segments: form.audience_segments,
      audience_emails: form.audience_emails,
    });
    expect(Date.parse(reparsed.formSettings.opens_at ?? "")).toBe(Date.parse(form.opens_at!));
    expect(Date.parse(reparsed.formSettings.closes_at ?? "")).toBe(Date.parse(form.closes_at!));

    expect(reparsed.questions).toHaveLength(8);
    for (let i = 0; i < questions.length; i++) {
      const orig = questions[i]!;
      const re = reparsed.questions[i]!;
      expect(re.question_type).toBe(orig.question_type);
      expect(re.prompt).toBe(orig.prompt);
      expect(re.prompt_vi).toBe(orig.prompt_vi);
      expect(re.required).toBe(orig.required);
      expect(re.audience_mode).toBe(orig.audience_mode);
      expect(re.audience_plans).toEqual(orig.audience_plans);
      expect(re.audience_segments).toEqual(orig.audience_segments);
      expect(re.audience_emails).toEqual(orig.audience_emails);
    }
    expect(reparsed.questions[0]?.config.allow_other).toBe(true);
    expect(reparsed.questions[0]?.config.options?.map((o) => [o.label, o.label_vi])).toEqual([
      ["Student", "Sinh viên"],
      ["Lecturer", "Giảng viên"],
    ]);
    expect(reparsed.questions[5]?.config).toMatchObject(questions[5]!.config);
    expect(reparsed.questions[7]?.config.allowed_categories).toEqual(["pdf", "image"]);
  });
});
