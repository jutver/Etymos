import { supabase } from "@etymos/shared";
import { tr, t } from "./i18n";
import { SseHttpError, openSseStream } from "./sse";

export interface BackendJob {
  job_id: string;
  status: string;
  input_type: string;
  progress?: number;
  current_step?: string;
  message?: string;
  report_id?: string;
  input_name?: string;
  error?: string;
}

export interface BackendReport {
  overall_score: number;
  total_input_chunks: number;
  input_text?: string;
  /** AI-generated-content detection (backend/ai_detector.py). Raw snake_case
   * block — parse it with `parseAiDetection` (lib/aiDetection.ts). Absent on
   * reports produced before the detector existed. */
  ai_detection?: unknown;
  published_paper_match?: unknown;
  /** Set when the check was paid with a credit (see CheckedDocument.unlockedTier). */
  unlocked_tier?: "student" | "professional" | null;
  matched_papers: Array<{
    source_paper_id: string;
    source_title: string;
    likely_count?: number;
    suspicious_count?: number;
    common_definition_count?: number;
    max_similarity?: number;
  }>;
  matches: Array<{
    label: string;
    input_section?: string;
    source_paper_id: string;
    source_title?: string;
    source_section?: string;
    input_chunk_id?: string;
    source_chunk_id?: string;
    input_sentence: string;
    source_sentence: string;
    semantic_similarity: number;
    word_overlap?: number;
    char_ngram_overlap?: number;
    /** Absolute character offsets of `input_sentence` inside `input_text`.
     * The backend OMITS this key (it never zeroes it) when it could not
     * localise the sentence, and reports produced before offsets shipped
     * lack it entirely — so presence of this object is the capability check
     * for "we have real offsets for this match". */
    input_offset?: BackendMatchInputOffset;
    /** Offsets of `source_sentence` inside its own source chunk. */
    source_offset?: BackendMatchSourceOffset;
    /** Boxes of the match on the uploaded PDF (backend pdf_geometry.py). */
    pdf_rects?: unknown;
  }>;
  coverage?: Record<string, unknown>;
  /** Present since the scoring fix; carries the new figure's provenance plus
   * `legacy_overall_score` for comparison. */
  scoring?: BackendScoring;
  /** Structural view of `input_text` (backend/document_model.py's
   * build_document), present whenever the backend had a `document` to
   * attach — every PDF/.docx check today; absent for reports generated
   * before this shipped. Drives the Document view's headings/lists/tables/
   * page breaks — see screens/Analyzing's passage builder. */
  document?: BackendDocument;
  queries?: string[];
  warnings?: string[];
}

export interface BackendDocumentBlock {
  block_id: string;
  section: string;
  label: string;
  /** "title" | "heading" | "paragraph" | "list_item" | "table" | "image" | "formula" */
  type: string;
  index: number;
  /** Inclusive character offset into `BackendReport.input_text`. */
  start: number;
  /** Exclusive character offset into `BackendReport.input_text`. */
  end: number;
  level?: number;
  list_type?: string;
  list_number?: number;
  list_depth?: number;
  page?: number;
  layout_band?: number;
  column_role?: "full" | "left" | "right";
  column_count?: 1 | 2;
  rows?: string[][];
  /** Supabase Storage URL for an extracted image; present on `type: "image"`,
   * image-fallback `"table"`, or image-fallback `"formula"` blocks. */
  image_url?: string | null;
  formula_latex?: string | null;
  equation_number?: string | null;
  inline_formulas?: Array<{ start: number; end: number; latex: string }> | null;
  /** The block's own words when it has none in `input_text` - set on the
   * zero-length section-heading blocks (backend/document_model.py's
   * _interleave_section_headings). */
  text?: string;
  /** True for a section's own heading line kept from the original file. */
  section_heading?: boolean;
  /** Inline bold/italic ranges, offsets relative to this block's `start`. */
  marks?: Array<{ start: number; end: number; style: "bold" | "italic" }>;
}

export interface BackendDocument {
  version?: number;
  total_chars?: number;
  sections?: Array<{ section: string; label: string; start: number; end: number }>;
  blocks?: BackendDocumentBlock[];
  text_field?: string;
  extraction_meta?: unknown;
}

export interface BackendMatchInputOffset {
  /** Inclusive character index into `BackendReport.input_text`. */
  start: number;
  /** Exclusive character index into `BackendReport.input_text`. */
  end: number;
  length: number;
  section?: string | null;
  block_id?: string | null;
  chunk_id?: string | null;
  chunk_start?: number | null;
  chunk_end?: number | null;
}

export interface BackendMatchSourceOffset {
  chunk_id?: string | null;
  chunk_start?: number | null;
  chunk_end?: number | null;
  length?: number;
}

export interface BackendScoring {
  version?: string | number;
  method?: string;
  total_chars?: number;
  matched_chars?: number;
  covered_chars?: number;
  raw_coverage_percent?: number;
  /** The pre-fix percentage, which double-counted overlapping matches. */
  legacy_overall_score?: number;
  legacy_total_chars?: number;
}

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:8000";

function buildUrl(path: string) {
  return `${API_BASE_URL}${path}`;
}

async function errorMessageFromResponse(response: Response): Promise<string> {
  return (await errorFromResponse(response)).message;
}

/** An ApiError for a failed response. A structured `detail` (an object, e.g.
 * the re-check endpoint's `{code, message, quote}`) is kept on `.detail`. */
async function errorFromResponse(response: Response): Promise<ApiError> {
  const text = await response.text();
  try {
    const parsed = JSON.parse(text) as { detail?: unknown };
    if (typeof parsed.detail === "string") return new ApiError(parsed.detail, response.status);
    if (parsed.detail && typeof parsed.detail === "object") {
      const message = (parsed.detail as { message?: unknown }).message;
      return new ApiError(typeof message === "string" ? message : text, response.status, parsed.detail);
    }
  } catch {
    // response wasn't JSON — fall back to raw text
  }
  return new ApiError(text || t("Request failed with {{status}}", { status: response.status }), response.status);
}

export async function getAccessToken(): Promise<string | null> {
  const { data, error } = await supabase.auth.getSession();
  if (error) return null;
  return data.session?.access_token ?? null;
}

async function getAuthHeader(): Promise<Record<string, string>> {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    throw new Error(tr("Your session has expired. Please sign in again and retry."));
  }
  return { Authorization: `Bearer ${accessToken}` };
}

/** Carries the HTTP status so callers can distinguish "the backend has no
 * record of this job" (404 — the job is gone for good, e.g. the API process
 * restarted and lost its in-memory job table) from "the backend is momentarily
 * unreachable" (network error — worth retrying). Job reconciliation depends on
 * that difference: only the former may resolve a job to `failed`. */
export class ApiError extends Error {
  readonly status: number;
  readonly detail?: unknown;

  constructor(message: string, status: number, detail?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

/** True when the backend positively answered "no such job" — as opposed to not
 * answering at all. */
export function isJobMissingError(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const authHeader = await getAuthHeader();
  const response = await fetch(buildUrl(path), {
    ...init,
    headers: { "Content-Type": "application/json", ...authHeader, ...init?.headers },
  });

  if (!response.ok) {
    throw await errorFromResponse(response);
  }

  return response.json() as Promise<T>;
}

export type BalanceSource = "plan" | "standard" | "premium";

export async function submitTextCheck(text: string, balanceSource: BalanceSource): Promise<BackendJob> {
  return requestJson<BackendJob>("/api/check/text", {
    method: "POST",
    body: JSON.stringify({ text, balance_source: balanceSource }),
  });
}

// Uploads go to Supabase Storage first, then the backend fetches them from
// there (POST /api/check/stored-file). For some networks (e.g. ISPs in
// Vietnam) Cloudflare routes api.etymos.site through Europe, where a multi-MB
// upload crawls at a few KB/s and is cut off after ~3 minutes ("Failed to
// fetch"), while Supabase Storage is served from Hong Kong.
const DOCUMENTS_BUCKET = "documents";

function fileExtension(file: File): "pdf" | "docx" {
  return file.name.toLowerCase().endsWith(".docx") ? "docx" : "pdf";
}

/** Sends the file straight to the API (the old path), for when Storage is unavailable. */
async function submitPdfCheckDirect(file: File, balanceSource: BalanceSource): Promise<BackendJob> {
  const authHeader = await getAuthHeader();
  const formData = new FormData();
  formData.append("file", file);
  formData.append("balance_source", balanceSource);
  const response = await fetch(buildUrl("/api/check/pdf"), {
    method: "POST",
    headers: { ...authHeader },
    body: formData,
  });

  if (!response.ok) {
    throw new ApiError(await errorMessageFromResponse(response), response.status);
  }

  return response.json() as Promise<BackendJob>;
}

export async function submitPdfCheck(file: File, balanceSource: BalanceSource): Promise<BackendJob> {
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) throw new Error(tr("Your session has expired. Please sign in again and retry."));

  const ext = fileExtension(file);
  const storagePath = `${userId}/uploads/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(DOCUMENTS_BUCKET).upload(storagePath, file, {
    contentType:
      ext === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    upsert: false,
  });
  if (error) {
    console.warn("Upload to storage failed; sending the file to the API instead:", error);
    return submitPdfCheckDirect(file, balanceSource);
  }

  try {
    return await requestJson<BackendJob>("/api/check/stored-file", {
      method: "POST",
      body: JSON.stringify({ storage_path: storagePath, file_name: file.name, balance_source: balanceSource }),
    });
  } catch (err) {
    // The check never started, so the upload has no use (the backend only
    // removes the uploads it was given).
    void supabase.storage.from(DOCUMENTS_BUCKET).remove([storagePath]);
    // A backend from before this endpoint existed: use the old path.
    if (err instanceof ApiError && err.status === 404) return submitPdfCheckDirect(file, balanceSource);
    throw err;
  }
}

// --- Save & re-check (backend/api/recheck_quota.py, backend/recheck.py) -----

/** One editor block: its data-block-id (the passage id) and its text. */
export interface RecheckBlock {
  block_id: string;
  text: string;
}

export type RecheckCost = "free" | "check";

export interface RecheckQuote {
  tier: "free" | "student" | "professional";
  /** Added or replaced words since the last paid check, 0..1. */
  changed_ratio: number;
  change_limit: number;
  free_used: number;
  free_limit: number;
  free_left: number;
  cost: RecheckCost;
}

export function quoteRecheck(reportId: string, blocks: RecheckBlock[]): Promise<RecheckQuote> {
  return requestJson<RecheckQuote>(`/api/reports/${encodeURIComponent(reportId)}/recheck/quote`, {
    method: "POST",
    body: JSON.stringify({ blocks }),
  });
}

export interface RecheckRequest {
  blocks: RecheckBlock[];
  versionId: string | null;
  expectedCost: RecheckCost;
  balanceSource?: BalanceSource;
}

export interface RecheckJob {
  job_id: string;
  status: string;
  quote: RecheckQuote;
}

/** 409 with `{code: "cost_changed", quote}` when the price moved since the
 * quote, or `{code: "already_running"}`; 402 when the balance is empty. */
export function submitRecheck(reportId: string, request: RecheckRequest): Promise<RecheckJob> {
  return requestJson<RecheckJob>(`/api/reports/${encodeURIComponent(reportId)}/recheck`, {
    method: "POST",
    body: JSON.stringify({
      blocks: request.blocks,
      version_id: request.versionId,
      expected_cost: request.expectedCost,
      balance_source: request.balanceSource ?? null,
    }),
  });
}

/** Makes an earlier re-check's result (text, matches, score) the current
 * report again. Free: nothing is re-run. */
export function restoreCheck(reportId: string, checkId: string): Promise<{ status: string; overall_score: number }> {
  return requestJson(`/api/reports/${encodeURIComponent(reportId)}/checks/${encodeURIComponent(checkId)}/restore`, {
    method: "POST",
  });
}

/** The fresh quote a 409 "cost_changed" carries, if this is one. */
export function changedRecheckQuote(error: unknown): RecheckQuote | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null;
  const detail = error.detail as { code?: string; quote?: RecheckQuote } | undefined;
  return detail?.code === "cost_changed" && detail.quote ? detail.quote : null;
}

export interface UnlockDocumentResponse {
  status: "ok" | "already_unlocked";
  unlocked_tier: "student" | "professional";
  standard_credits: number;
  premium_credits: number;
}

/** Spends one Standard (tier "student") or Premium (tier "professional")
 * credit to unlock that tier's features on one document. */
export function unlockDocument(documentId: string, tier: "student" | "professional"): Promise<UnlockDocumentResponse> {
  return requestJson<UnlockDocumentResponse>(`/api/documents/${encodeURIComponent(documentId)}/unlock`, {
    method: "POST",
    body: JSON.stringify({ tier }),
  });
}

export async function getJob(jobId: string): Promise<BackendJob> {
  return requestJson<BackendJob>(`/api/jobs/${jobId}`);
}

export async function getReport(reportId: string): Promise<BackendReport> {
  return requestJson<BackendReport>(`/api/reports/${reportId}`);
}

export interface RewriteResponse {
  success: boolean;
  rewritten_text: string;
  /** Quick check of the rewrite against the report's sources, when a report
   * id was sent. The backend regenerates a rewrite that still overlaps one,
   * so this is the least-overlapping attempt's verdict. */
  check?: QuickCheckResponse | null;
}

/** With `reportId`, the rewrite is checked against that report's sources and
 * regenerated while it still overlaps one (backend ai_rewrite.py). */
export async function rewriteText(inputSentence: string, sourceSentence: string, reportId?: string): Promise<RewriteResponse> {
  return requestJson<RewriteResponse>("/api/ai/rewrite", {
    method: "POST",
    body: JSON.stringify({ input_sentence: inputSentence, source_sentence: sourceSentence, report_id: reportId }),
  });
}

/** One source sentence the checked passage still overlaps (backend/quick_check.py). */
export interface QuickCheckHit {
  label: "likely_plagiarism" | "suspicious" | "common_academic_definition";
  /** LABEL_WEIGHT of `label` (1 / 0.5 / 0.1) — what it adds to the score. */
  weight: number;
  input_sentence: string;
  source_sentence: string;
  source_paper_id: string;
  source_title: string;
  semantic_similarity: number;
  word_overlap: number;
  char_ngram_overlap: number;
}

export interface QuickCheckResponse {
  status: "clean" | "flagged";
  hits: QuickCheckHit[];
  checked_sentences: number;
  corpus_size: number;
}

/** "Check nhanh": compares one rewritten / hand-edited passage with the sources
 * this report already found. No search, no download, no check used from the quota. */
export async function quickCheckPassage(
  reportId: string,
  text: string,
  /** The page's matched source sentences, used only when the backend has no copy of the report. */
  sources: { title: string; text: string }[] = [],
): Promise<QuickCheckResponse> {
  return requestJson<QuickCheckResponse>(`/api/reports/${encodeURIComponent(reportId)}/quick-check`, {
    method: "POST",
    body: JSON.stringify({
      text: text.slice(0, 4000),
      sources: sources.slice(0, 500).map((s) => ({ title: s.title.slice(0, 1000), text: s.text.slice(0, 5000) })),
    }),
  });
}

export interface ExplainMatchResponse {
  match_id: string;
  language: "en" | "vi";
  explanation: string;
  source: "llm:gemini" | "facts";
  model: string | null;
  cached: boolean;
}

/** Generate (or return cached) passage-specific AI explanation for one match. */
export async function explainReportMatch(
  reportId: string,
  matchId: string,
  language: "en" | "vi",
  signal?: AbortSignal,
): Promise<ExplainMatchResponse> {
  return requestJson<ExplainMatchResponse>(
    `/api/reports/${encodeURIComponent(reportId)}/matches/${encodeURIComponent(matchId)}/explain`,
    {
      method: "POST",
      body: JSON.stringify({ language }),
      signal,
    },
  );
}

/** Asks the backend to load this report's sources and the embedding model
 * ahead of the first quick check. Fire and forget. */
export async function warmQuickCheck(reportId: string): Promise<void> {
  await requestJson<{ status: string }>(`/api/reports/${encodeURIComponent(reportId)}/quick-check/warm`, {
    method: "POST",
  });
}

export interface DeleteAccountResponse {
  deleted: boolean;
  user_id: string;
}

/** Self-service account deletion (`DELETE /api/account` in backend/api/app.py).
 * Takes no id — the backend derives the target strictly from the caller's
 * own verified JWT, so this can only ever delete the signed-in user's own
 * account. Used both by an eventual self-delete UI and by the
 * admin-requested deletion-confirm flow (CHANGES_I_WANT.md Admin Portal #3)
 * once the user clicks "confirm" in that dialog. */
export async function deleteOwnAccount(): Promise<DeleteAccountResponse> {
  return requestJson<DeleteAccountResponse>("/api/account", { method: "DELETE" });
}

export type MarkerPreviewStatus = "pending" | "ready" | "failed" | "unavailable";

/** Status/result of the marker-pdf conversion (backend/marker_preview.py)
 * that replaces the raw-PDF preview in the Report page's Original view —
 * see components/MarkerDocumentViewer.tsx. `html` is only present once
 * `status === "ready"`; `docx_ready` gates showing the "Download .docx"
 * button. `"unavailable"` (as opposed to "failed") covers every case where
 * no preview will ever show up for this report (a .docx-sourced check, one
 * predating this feature, or a backend restart that dropped the in-memory
 * entry) — the frontend treats it the same as "failed", just without
 * implying a retry would help. */
export interface MarkerPreview {
  status: MarkerPreviewStatus;
  html: string | null;
  docx_ready: boolean;
  error?: string | null;
}

export async function getMarkerPreview(reportId: string): Promise<MarkerPreview> {
  return requestJson<MarkerPreview>(`/api/reports/${reportId}/marker-preview`);
}

/** Polls until the marker-pdf conversion settles one way or
 * another. Stops on "ready", "failed", AND "unavailable" — none of those
 * three will ever change on their own without a fresh check. */
export async function pollMarkerPreview(
  reportId: string,
  onProgress?: (preview: MarkerPreview) => void,
): Promise<MarkerPreview> {
  let preview = await getMarkerPreview(reportId);
  onProgress?.(preview);

  while (preview.status === "pending") {
    await new Promise((resolve) => window.setTimeout(resolve, 2000));
    preview = await getMarkerPreview(reportId);
    onProgress?.(preview);
  }

  return preview;
}

/** Downloads the real .docx marker-pdf produced (backend Pandoc step) and
 * saves it client-side. A plain `<a href>` can't carry the auth header this
 * endpoint requires, so this fetches the bytes and triggers the save via a
 * throwaway blob URL instead. */
export async function downloadMarkerPreviewDocx(reportId: string, fileName: string): Promise<void> {
  const authHeader = await getAuthHeader();
  const response = await fetch(buildUrl(`/api/reports/${reportId}/marker-preview/docx`), {
    headers: { ...authHeader },
  });
  if (!response.ok) {
    throw new ApiError(await errorMessageFromResponse(response), response.status);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName.endsWith(".docx") ? fileName : `${fileName}.docx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** How often pollJob() asks about a running check. */
export const JOB_POLL_MS = 5000;

/** True when a request failed without telling us anything about the job: no
 * answer at all (offline, backend down: fetch throws a TypeError), a server
 * error, or a timeout/rate limit. Worth asking again. */
export function isTransientApiError(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  return error instanceof ApiError && (error.status >= 500 || error.status === 408 || error.status === 429);
}

/** pollJob() passed its deadline without the job finishing. */
export class JobDeadlineError extends Error {
  constructor() {
    super("Job deadline passed");
    this.name = "JobDeadlineError";
  }
}

export interface PollJobOptions {
  /** Epoch ms. Past it, an unfinished or unreachable job throws JobDeadlineError. */
  deadline?: number;
  /** Called on each request that failed transiently; polling carries on. */
  onUnreachable?: (error: unknown) => void;
  /** Stops polling (throws an AbortError) when aborted. */
  signal?: AbortSignal;
}

/** Polls a check job every JOB_POLL_MS until it completes or fails. A request
 * that fails transiently (see isTransientApiError) is retried rather than
 * thrown, so a brief connection drop can't end a check that's still running
 * on the backend. Throws on a definite answer (404: the job is gone) or once
 * `deadline` passes. */
export async function pollJob(
  jobId: string,
  onProgress?: (job: BackendJob) => void,
  { deadline = Infinity, onUnreachable, signal }: PollJobOptions = {},
): Promise<BackendJob> {
  for (let first = true; ; first = false) {
    if (!first) await new Promise((resolve) => window.setTimeout(resolve, JOB_POLL_MS));
    signal?.throwIfAborted();
    try {
      const job = await getJob(jobId);
      onProgress?.(job);
      if (job.status === "completed" || job.status === "failed") return job;
    } catch (error) {
      if (!isTransientApiError(error)) throw error;
      onUnreachable?.(error);
    }
    if (Date.now() > deadline) throw new JobDeadlineError();
  }
}

const STREAM_RETRY_DELAYS_MS = [1000, 2000, 4000, 5000];

function isTerminalJobStatus(status: string | undefined): boolean {
  return status === "completed" || status === "failed";
}

function normalizeStreamError(error: unknown): unknown {
  if (error instanceof SseHttpError) {
    return new ApiError(error.message, error.status);
  }
  return error;
}

function isNonRetryableStreamError(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 401 || error.status === 403 || error.status === 404);
}

function waitForOnlineOrDelay(delayMs: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"));
      return;
    }
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) globalThis.clearTimeout(timer);
      if (typeof window !== "undefined") window.removeEventListener("online", onOnline);
      signal?.removeEventListener("abort", onAbort);
      resolve();
    };
    const onOnline = () => finish();
    const onAbort = () => {
      if (settled) return;
      settled = true;
      if (timer !== null) globalThis.clearTimeout(timer);
      if (typeof window !== "undefined") window.removeEventListener("online", onOnline);
      reject(signal?.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (typeof window !== "undefined" && typeof navigator !== "undefined" && !navigator.onLine) {
      window.addEventListener("online", onOnline, { once: true });
      timer = globalThis.setTimeout(finish, Math.max(delayMs, 30_000));
      return;
    }
    timer = globalThis.setTimeout(finish, delayMs);
  });
}

export interface StreamJobExtras extends PollJobOptions {
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
}

/**
 * Streams a single document-check job over SSE (`GET /api/jobs/{jobId}/stream`)
 * until it completes or fails. Reconnects automatically with progressive backoff
 * and fresh tokens on transient drops, while halting immediately on 401/403/404
 * or missing auth session.
 */
export async function streamJob(
  jobId: string,
  onProgress?: (job: BackendJob) => void,
  { deadline = Infinity, onUnreachable, signal, fetchImpl, getToken = getAccessToken }: StreamJobExtras = {},
): Promise<BackendJob> {
  let attempts = 0;
  let latest: BackendJob | null = null;

  for (;;) {
    signal?.throwIfAborted();
    if (Date.now() > deadline) throw new JobDeadlineError();

    try {
      await openSseStream({
        url: buildUrl(`/api/jobs/${encodeURIComponent(jobId)}/stream`),
        getToken,
        requireAuth: true,
        heartbeatTimeoutMs: 55_000,
        signal,
        fetchImpl,
        onEvent: (evt) => {
          if (evt.event !== "job" && evt.event !== "message") return;
          const job = JSON.parse(evt.data) as BackendJob;
          attempts = 0;
          latest = job;
          onProgress?.(job);
        },
      });
      if (latest && isTerminalJobStatus((latest as BackendJob).status)) {
        return latest;
      }
      throw new TypeError("SSE stream closed before completion");
    } catch (rawErr) {
      if (signal?.aborted) throw rawErr;
      const err = normalizeStreamError(rawErr);
      if (isNonRetryableStreamError(err)) throw err;
      if (Date.now() > deadline) throw new JobDeadlineError();
      onUnreachable?.(err);
      const delay = STREAM_RETRY_DELAYS_MS[Math.min(attempts, STREAM_RETRY_DELAYS_MS.length - 1)]!;
      attempts += 1;
      await waitForOnlineOrDelay(delay, signal);
    }
  }
}

export interface JobsSnapshotPayload {
  jobs: BackendJob[];
  missing_job_ids: string[];
}

export interface StreamJobsHandlers {
  onSnapshot?: (snapshot: JobsSnapshotPayload) => void;
  onJob?: (job: BackendJob) => void;
  onUnreachable?: (error: unknown) => void;
}

/**
 * Streams status updates for multiple in-progress jobs owned by the signed-in user
 * via `GET /api/jobs/stream`. Returns cleanly once the server closes the stream after
 * all tracked jobs finish or when `signal` aborts.
 */
export async function streamJobs(
  jobIds: string[],
  handlers: StreamJobsHandlers,
  { signal, fetchImpl, getToken = getAccessToken }: {
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    getToken?: () => Promise<string | null>;
  } = {},
): Promise<void> {
  const uniqueIds = Array.from(new Set(jobIds.filter(Boolean))).slice(0, 50);
  if (uniqueIds.length === 0) return;

  const activeIds = new Set(uniqueIds);
  const query = `?job_ids=${encodeURIComponent(uniqueIds.join(","))}`;
  let attempts = 0;

  for (;;) {
    if (signal?.aborted || activeIds.size === 0) return;
    let streamComplete = false;

    try {
      await openSseStream({
        url: buildUrl(`/api/jobs/stream${query}`),
        getToken,
        requireAuth: true,
        heartbeatTimeoutMs: 55_000,
        signal,
        fetchImpl,
        onEvent: (evt) => {
          if (evt.event === "snapshot") {
            attempts = 0;
            const snapshot = JSON.parse(evt.data) as JobsSnapshotPayload;
            for (const missing of snapshot.missing_job_ids ?? []) activeIds.delete(missing);
            for (const job of snapshot.jobs ?? []) {
              if (isTerminalJobStatus(job.status)) activeIds.delete(job.job_id);
            }
            handlers.onSnapshot?.(snapshot);
            if (activeIds.size === 0) streamComplete = true;
          } else if (evt.event === "job") {
            attempts = 0;
            const job = JSON.parse(evt.data) as BackendJob;
            if (isTerminalJobStatus(job.status)) activeIds.delete(job.job_id);
            handlers.onJob?.(job);
            if (activeIds.size === 0) streamComplete = true;
          }
        },
      });
      if (streamComplete || activeIds.size === 0) return;
      throw new TypeError("Jobs SSE stream closed while checks remain active");
    } catch (rawErr) {
      if (signal?.aborted) return;
      const err = normalizeStreamError(rawErr);
      if (isNonRetryableStreamError(err)) throw err;
      handlers.onUnreachable?.(err);
      const delay = STREAM_RETRY_DELAYS_MS[Math.min(attempts, STREAM_RETRY_DELAYS_MS.length - 1)]!;
      attempts += 1;
      await waitForOnlineOrDelay(delay, signal);
    }
  }
}

export interface UserPreferencesPayload {
  theme_preference: "light" | "dark";
  email_on_check_done: boolean;
}

export function getPreferences(): Promise<UserPreferencesPayload> {
  return requestJson<UserPreferencesPayload>("/api/account/preferences");
}

export function updatePreferences(patch: Partial<UserPreferencesPayload>): Promise<UserPreferencesPayload> {
  return requestJson<UserPreferencesPayload>("/api/account/preferences", {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

// --- Recovery email (backend/api/recovery_email.py) ------------------------

export interface RecoveryEmailStatus {
  email: string | null;
  verified: boolean;
  pending: boolean;
}

export function getRecoveryEmail(): Promise<RecoveryEmailStatus> {
  return requestJson<RecoveryEmailStatus>("/api/account/recovery-email");
}

/** Saves the address and emails it a 6-digit confirmation code (valid 30
 * minutes). It can't be used for account recovery until the code is confirmed. */
export function setRecoveryEmail(email: string): Promise<RecoveryEmailStatus> {
  return requestJson<RecoveryEmailStatus>("/api/account/recovery-email", {
    method: "PUT",
    body: JSON.stringify({ email }),
  });
}

export function removeRecoveryEmail(): Promise<RecoveryEmailStatus> {
  return requestJson<RecoveryEmailStatus>("/api/account/recovery-email", { method: "DELETE" });
}

/** Checks the 6-digit code emailed to the pending recovery address. ApiError
 * detail: wrong_code, expired, too_many_attempts, no_code, in_use. */
export function confirmRecoveryEmail(code: string): Promise<RecoveryEmailStatus> {
  return requestJson<RecoveryEmailStatus>("/api/account/recovery-email/confirm", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
}

async function postPublic<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(buildUrl(path), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new ApiError(await errorMessageFromResponse(response), response.status);
  return response.json() as Promise<T>;
}

/** Account recovery, step 1: if `email` is a confirmed recovery address, the
 * backend emails it a 6-digit code. Answers the same either way. */
export function requestRecoveryCode(email: string): Promise<{ ok: boolean }> {
  return postPublic("/api/auth/recovery/request", { email });
}

export interface RecoveryAccount {
  user_id: string;
  email: string;
  name: string;
}

/** Account recovery, step 2. Without `userId`, a correct code returns the
 * accounts using this recovery email ({ accounts }) and stays valid. With
 * the chosen `userId`, the code is spent and that account's Supabase
 * recovery token_hash returned, to redeem with `supabase.auth.verifyOtp`.
 * Any failure is ApiError 400 "invalid_code" (or 429 when rate limited). */
export function verifyRecoveryCode(email: string, code: string): Promise<{ accounts: RecoveryAccount[] }>;
export function verifyRecoveryCode(email: string, code: string, userId: string): Promise<{ token_hash: string }>;
export function verifyRecoveryCode(email: string, code: string, userId?: string) {
  return postPublic("/api/auth/recovery/verify", userId ? { email, code, user_id: userId } : { email, code });
}

// --- Payments (backend/api/payments.py) ------------------------------------

export type PaymentItem =
  | { kind: "plan"; plan_tier: "student" | "professional"; billing_cycle: "monthly" | "annual" }
  | { kind: "pack"; pack_id: "pack-standard" | "pack-premium"; quantity: number };

export interface PaymentDiscount {
  source: "auto" | "code";
  type: "percent" | "fixed";
  value: number;
}

export interface PaymentQuote {
  list_amount: number;
  amount: number;
  discount: PaymentDiscount | null;
}

export interface PaymentTransfer {
  bank: string;
  account_number: string;
  account_name: string;
  amount: number;
  /** Transfer content: the order's payment code. */
  content: string;
  qr_url: string;
}

export interface PaymentOrder {
  id: string;
  status: "pending" | "success" | "declined" | "cancelled";
  kind: "plan" | "pack";
  plan_tier: "student" | "professional" | null;
  billing_cycle: "monthly" | "annual" | null;
  pack_id: "pack-standard" | "pack-premium" | null;
  quantity: number;
  amount: number;
  list_amount: number;
  payment_code: string | null;
  created_at: string;
  expires_at: string | null;
  paid_at: string | null;
  /** Bank transfer details; null once the order is paid, cancelled or expired. */
  transfer: PaymentTransfer | null;
}

/** Server-side price for an item. ApiError detail on a bad discount code:
 * discount_invalid, discount_inactive, discount_not_started,
 * discount_expired, discount_limit_reached, discount_already_used,
 * discount_not_eligible, discount_not_applicable. */
export function quotePayment(item: PaymentItem, discountCode?: string): Promise<PaymentQuote> {
  return requestJson<PaymentQuote>("/api/payments/quote", {
    method: "POST",
    body: JSON.stringify({ ...item, discount_code: discountCode || null }),
  });
}

/** Creates an order to pay by bank transfer. Any earlier unpaid order is
 * cancelled. A fully discounted order comes back already `success`. */
export function createPaymentOrder(item: PaymentItem, discountCode?: string): Promise<PaymentOrder> {
  return requestJson<PaymentOrder>("/api/payments/orders", {
    method: "POST",
    body: JSON.stringify({ ...item, discount_code: discountCode || null }),
  });
}

export async function getActivePaymentOrder(): Promise<PaymentOrder | null> {
  return (await requestJson<{ order: PaymentOrder | null }>("/api/payments/orders/active")).order;
}

export function getPaymentOrder(orderId: string): Promise<PaymentOrder> {
  return requestJson<PaymentOrder>(`/api/payments/orders/${encodeURIComponent(orderId)}`);
}

export function cancelPaymentOrder(orderId: string): Promise<PaymentOrder> {
  return requestJson<PaymentOrder>(`/api/payments/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST" });
}

// --- Account notices ---------------------------------------------------------

/** Tells the backend the password was just changed, so the login email gets a
 * "your password was changed" notice. Best-effort: never throws. Call it
 * while the session is still valid (before any sign-out). */
export async function notifyPasswordChanged(): Promise<void> {
  try {
    await requestJson<{ ok: boolean }>("/api/account/password-changed", { method: "POST" });
  } catch (err) {
    console.warn("Password-change notice failed", err);
  }
}

// --- Support (backend/api/support.py) --------------------------------------

export type SupportCategory = "billing" | "account" | "checks" | "bug" | "other";
export type SupportStatus = "open" | "pending" | "resolved" | "closed";

export interface SupportAttachment {
  id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  /** Signed, expires after ~10 minutes. Null when the stored file was removed. */
  url: string | null;
  file_deleted?: boolean;
}

export interface SupportTicketSummary {
  number: number;
  subject: string;
  category: SupportCategory;
  status: SupportStatus;
  created_at: string;
  updated_at: string;
  last_agent_message_at: string | null;
}

export interface SupportMessage {
  id: string;
  from: "you" | "support";
  body: string;
  channel: "web" | "email" | "admin";
  created_at: string;
  attachments: SupportAttachment[];
}

export interface SupportConversation extends SupportTicketSummary {
  messages: SupportMessage[];
}

/** Attachment limits, mirrored from support.py so the form can say no before uploading. */
export const SUPPORT_MAX_FILES = 5;
export const SUPPORT_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const SUPPORT_FILE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp,application/pdf";

async function optionalAuthHeader(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function sendForm<T>(path: string, form: FormData, headers: Record<string, string>): Promise<T> {
  const response = await fetch(buildUrl(path), { method: "POST", headers, body: form });
  if (!response.ok) throw await errorFromResponse(response);
  return response.json() as Promise<T>;
}

function supportForm(fields: Record<string, string | undefined>, files: File[]): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) if (value !== undefined) form.append(key, value);
  for (const file of files) form.append("files", file);
  return form;
}

/** Opens a ticket. Signed in, it is tied to the account (email/name are
 * ignored); signed out, `email` is required. ApiError detail: invalid_email,
 * invalid_subject, invalid_body, body_too_long, invalid_category,
 * too_many_files, file_too_large, file_type, too_many_requests, support_banned
 * (403; `.detail.reason` carries the admin's message when signed in). */
export async function openSupportTicket(input: {
  category: SupportCategory;
  subject: string;
  body: string;
  email?: string;
  name?: string;
  website?: string;
  /** This browser's support-ban note (lib/supportBan.ts), when signed out. */
  device?: string;
  files: File[];
}): Promise<{ number: number; signed_in: boolean }> {
  const { files, ...fields } = input;
  return sendForm("/api/support/tickets", supportForm(fields, files), await optionalAuthHeader());
}

export type SupportStanding =
  | { banned: false }
  | { banned: true; permanent: boolean; until: string | null; reason: string | null; device_token: string | null };

/** Whether the signed-in account may contact support. */
export function getSupportStanding(): Promise<SupportStanding> {
  return requestJson("/api/support/standing");
}

/** Signed out: whether the account behind a browser's ban note is still banned. */
export function getDeviceSupportStanding(token: string): Promise<{ banned: boolean }> {
  return sendForm("/api/support/standing/device", supportForm({ token }, []), {});
}

/** My requests, newest activity first. Read straight from the database
 * (my_support_tickets, supabase/migrations/20261104010000_my_support_tickets.sql)
 * rather than through the API, which made the list slow; it returns the
 * same tickets and fields as GET /api/support/tickets. Opening one still
 * goes through the backend (getMySupportTicket). */
export async function listMySupportTickets(): Promise<{ items: SupportTicketSummary[] }> {
  const { data, error } = await supabase.rpc("my_support_tickets");
  if (error) throw new Error(error.message);
  return {
    items: ((data ?? []) as SupportTicketSummary[]).map((row) => ({ ...row, number: Number(row.number) })),
  };
}

export function getMySupportTicket(number: number): Promise<SupportConversation> {
  return requestJson(`/api/support/tickets/${number}`);
}

/** ApiError 409 "closed" when the ticket is closed, 403 "support_banned". */
export async function replyToMySupportTicket(number: number, body: string, files: File[]): Promise<SupportConversation> {
  return sendForm(`/api/support/tickets/${number}/messages`, supportForm({ body }, files), await getAuthHeader());
}

export async function getGuestSupportTicket(token: string): Promise<SupportConversation> {
  const response = await fetch(buildUrl(`/api/support/guest/${encodeURIComponent(token)}`));
  if (!response.ok) throw new ApiError(await errorMessageFromResponse(response), response.status);
  return response.json() as Promise<SupportConversation>;
}

export function replyAsGuest(token: string, body: string, files: File[]): Promise<SupportConversation> {
  return sendForm(`/api/support/guest/${encodeURIComponent(token)}/messages`, supportForm({ body }, files), {});
}

export interface ExportPdfPayload {
  version_kind: "original" | "saved" | "draft";
  version_id?: string | null;
  version_label?: string | null;
  document_title?: string | null;
  edited_html?: string | null;
  lang: "en" | "vi";
  snapshot_scores?: {
    similarity_score?: number | null;
    ai_score?: number | null;
    checked?: boolean;
  } | null;
}

/** Downloads a compiled PDF (original or layout-preserving edited document +
 * appended Similarity, AI & Matched Sources report pages). */
export async function exportReportPdf(
  reportId: string,
  payload: ExportPdfPayload,
): Promise<{ blob: Blob; filename: string }> {
  const headers = { ...(await getAuthHeader()), "Content-Type": "application/json" };
  const response = await fetch(buildUrl(`/api/reports/${encodeURIComponent(reportId)}/export-pdf`), {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw await errorFromResponse(response);
  const cd = response.headers.get("Content-Disposition") ?? "";
  const utfMatch = cd.match(/filename\*=UTF-8''([^;]+)/i);
  const asciiMatch = cd.match(/filename="([^"]+)"/i);
  const filename = utfMatch?.[1]
    ? decodeURIComponent(utfMatch[1])
    : asciiMatch?.[1] || "Etymos Report.pdf";
  return { blob: await response.blob(), filename };
}
