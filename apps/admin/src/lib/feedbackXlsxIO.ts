import {
  FEEDBACK_XLSX_MAX_BYTES,
  buildFeedbackFormWorkbookData,
  buildFeedbackTemplateWorkbookData,
  sanitizeFeedbackFilename,
  type AdminFeedbackQuestion,
  type FeedbackFormConfig,
  type RawWorkbookSheet,
  type WorkbookCellSpec,
  type WorkbookSheetSpec,
} from "@etymos/shared";
import type { Cell, CellObject, Row, Sheet } from "write-excel-file/browser";
import { t } from "./i18n";

export type XlsxFileErrorCode =
  | "xlsx_invalid_extension"
  | "xlsx_empty_file"
  | "xlsx_too_large"
  | "xlsx_unreadable";

export class XlsxFileError extends Error {
  code: XlsxFileErrorCode;
  constructor(code: XlsxFileErrorCode) {
    super(code);
    this.name = "XlsxFileError";
    this.code = code;
  }
}

function toCell(spec: WorkbookCellSpec): Cell {
  if (spec.value === null) return null;

  const base: CellObject = {
    value: spec.value,
    type:
      typeof spec.value === "number"
        ? Number
        : typeof spec.value === "boolean"
          ? Boolean
          : spec.value instanceof Date
            ? Date
            : String,
  };

  if (spec.fontWeight) base.fontWeight = spec.fontWeight;
  if (spec.backgroundColor) base.backgroundColor = spec.backgroundColor;
  if (spec.textColor) base.textColor = spec.textColor;
  if (spec.wrap) base.wrap = spec.wrap;

  return base;
}

/** Convert dependency-free `WorkbookSheetSpec[]` into `write-excel-file` sheet descriptors. */
export function toWriteExcelSheets<TFileContent = never>(
  specs: WorkbookSheetSpec[],
): Sheet<TFileContent>[] {
  return specs.map((spec) => ({
    sheet: spec.sheet,
    columns: spec.columns,
    data: spec.rows.map((row): Row => row.map(toCell)),
  }));
}

export async function downloadFeedbackXlsxTemplate(
  fileName = "etymos-feedback-form-template.xlsx",
): Promise<void> {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const specs = buildFeedbackTemplateWorkbookData();
  const sheets = toWriteExcelSheets(specs);
  await writeXlsxFile(sheets).toFile(fileName);
}

export async function exportFeedbackFormToXlsx(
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
  fileName?: string,
): Promise<void> {
  const { default: writeXlsxFile } = await import("write-excel-file/browser");
  const rawSlug = sanitizeFeedbackFilename(form.title || form.title_vi || "export")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  const resolvedName =
    fileName ?? `etymos-feedback-form-${rawSlug || "export"}.xlsx`;

  const specs = buildFeedbackFormWorkbookData(form, questions);
  const sheets = toWriteExcelSheets(specs);
  await writeXlsxFile(sheets).toFile(resolvedName);
}

export async function readFeedbackXlsxFile(file: File): Promise<RawWorkbookSheet[]> {
  if (!file.name.toLowerCase().endsWith(".xlsx")) {
    throw new XlsxFileError("xlsx_invalid_extension");
  }
  if (file.size <= 0) {
    throw new XlsxFileError("xlsx_empty_file");
  }
  if (file.size > FEEDBACK_XLSX_MAX_BYTES) {
    throw new XlsxFileError("xlsx_too_large");
  }

  try {
    const { default: readXlsxFile } = await import("read-excel-file/browser");
    const sheets = await readXlsxFile(file);
    return sheets.map((s) => ({
      name: s.sheet,
      rows: s.data,
    }));
  } catch {
    throw new XlsxFileError("xlsx_unreadable");
  }
}

export function friendlyXlsxFileError(err: unknown): string {
  const code = err instanceof XlsxFileError ? err.code : "xlsx_unreadable";
  switch (code) {
    case "xlsx_invalid_extension":
      return t("Please choose an .xlsx spreadsheet file.");
    case "xlsx_empty_file":
      return t("The selected spreadsheet file is empty.");
    case "xlsx_too_large":
      return t("Spreadsheet file exceeds the 5 MB size limit.");
    case "xlsx_unreadable":
    default:
      return t("Could not read this .xlsx file. Please make sure it is a valid Excel workbook.");
  }
}
