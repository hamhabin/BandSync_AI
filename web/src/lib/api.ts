import sampleFixture from "@fixtures/sample_analyze.json";
import type {
  AnalyzeRequestPayload,
  AnalyzeResult,
  BarsPreviewResponse,
  FeedbackResponse,
} from "../types/analyze";

export const DEFAULT_API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.replace(/\/+$/, "") ||
  "http://localhost:8000";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTwoNumberTuple(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === "number" &&
    Number.isFinite(value[0]) &&
    typeof value[1] === "number" &&
    Number.isFinite(value[1])
  );
}

async function readErrorDetail(response: Response): Promise<string> {
  let detail = `HTTP ${response.status}`;
  const rawText = await response.text().catch(() => "");
  if (!rawText) return detail;

  try {
    const errBody: unknown = JSON.parse(rawText);
    if (isRecord(errBody) && typeof errBody.detail === "string") {
      return errBody.detail;
    }
    if (isRecord(errBody) && errBody.detail !== undefined) {
      return JSON.stringify(errBody.detail);
    }
    return rawText;
  } catch {
    return rawText;
  }
}

/**
 * Runtime structural check for AnalyzeResult contract (engine/schema.py).
 */
export function assertAnalyzeResult(data: unknown): AnalyzeResult {
  if (!isRecord(data)) {
    throw new Error("응답 형식이 올바른 JSON 객체가 아닙니다.");
  }

  const requiredArrays = [
    "bars",
    "tempo",
    "events",
    "unmatched_ref",
    "sections",
    "warnings",
  ] as const;

  if (!isRecord(data.meta) || !isRecord(data.summary)) {
    throw new Error("응답에 meta 또는 summary 객체가 누락되었습니다.");
  }

  const { meta, summary } = data;
  if (!isRecord(meta.params) || !isRecord(meta.ref) || !isRecord(meta.perf)) {
    throw new Error("응답의 meta.params, meta.ref 또는 meta.perf가 올바르지 않습니다.");
  }
  if (!isTwoNumberTuple(meta.ref.range) || !isTwoNumberTuple(meta.perf.range)) {
    throw new Error("응답의 ref.range 또는 perf.range가 [시작, 종료] 형식이 아닙니다.");
  }
  if (typeof meta.bpm_ref !== "number" || !Number.isFinite(meta.bpm_ref)) {
    throw new Error("응답의 meta.bpm_ref가 유효한 숫자가 아닙니다.");
  }
  if (typeof summary.coverage !== "number" || !Number.isFinite(summary.coverage)) {
    throw new Error("응답의 summary.coverage가 유효한 숫자가 아닙니다.");
  }

  for (const key of requiredArrays) {
    if (!Array.isArray(data[key])) {
      throw new Error(`응답의 '${key}' 필드가 배열이 아닙니다.`);
    }
  }

  return data as unknown as AnalyzeResult;
}

/**
 * Runtime structural check for BarsPreviewResponse contract (api/main.py).
 */
export function assertBarsPreviewResponse(data: unknown): BarsPreviewResponse {
  if (!isRecord(data)) {
    throw new Error("마디 미리보기 응답 형식이 올바른 JSON 객체가 아닙니다.");
  }
  if (typeof data.filename !== "string") {
    throw new Error("마디 미리보기 응답에 filename이 누락되었습니다.");
  }
  if (
    typeof data.duration_sec !== "number" ||
    !Number.isFinite(data.duration_sec) ||
    typeof data.offset_sec !== "number" ||
    !Number.isFinite(data.offset_sec) ||
    typeof data.bpm_ref !== "number" ||
    !Number.isFinite(data.bpm_ref) ||
    typeof data.beats_per_bar !== "number" ||
    !Number.isFinite(data.beats_per_bar)
  ) {
    throw new Error("마디 미리보기 응답의 수치 필드가 올바르지 않습니다.");
  }
  if (!Array.isArray(data.bars)) {
    throw new Error("마디 미리보기 응답의 bars 필드가 배열이 아닙니다.");
  }
  for (const bar of data.bars) {
    if (
      !isRecord(bar) ||
      typeof bar.bar !== "number" ||
      typeof bar.ref_start !== "number" ||
      typeof bar.ref_end !== "number"
    ) {
      throw new Error("마디 미리보기 응답의 bar 항목 형식이 올바르지 않습니다.");
    }
  }

  return data as unknown as BarsPreviewResponse;
}

export function loadDemoFixture(): AnalyzeResult {
  return assertAnalyzeResult(sampleFixture);
}

export async function checkApiHealth(
  baseUrl = DEFAULT_API_BASE_URL,
  signal?: AbortSignal
): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/health`, { method: "GET", signal });
    if (!res.ok) return false;
    const body: unknown = await res.json();
    return isRecord(body) && body.ok === true;
  } catch {
    return false;
  }
}

export interface PreviewBarsPayload {
  reference: File;
  beats_per_bar?: number;
  bpm_override?: number;
  bar1_start_sec?: number;
}

export async function previewBars(
  payload: PreviewBarsPayload,
  baseUrl = DEFAULT_API_BASE_URL,
  signal?: AbortSignal
): Promise<BarsPreviewResponse> {
  const form = new FormData();
  form.append("reference", payload.reference);

  if (payload.beats_per_bar !== undefined) {
    form.append("beats_per_bar", String(payload.beats_per_bar));
  }
  if (payload.bpm_override !== undefined) {
    form.append("bpm_override", String(payload.bpm_override));
  }
  if (payload.bar1_start_sec !== undefined) {
    form.append("bar1_start_sec", String(payload.bar1_start_sec));
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/bars/preview`, {
      method: "POST",
      body: form,
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new Error(
      `백엔드 서버(${baseUrl}/bars/preview)에 연결할 수 없습니다. FastAPI 서버가 실행 중인지 확인하세요.`
    );
  }

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new Error(`마디 미리보기 실패 (${response.status}): ${detail}`);
  }

  const json: unknown = await response.json();
  return assertBarsPreviewResponse(json);
}

export async function analyzeAudio(
  payload: AnalyzeRequestPayload,
  baseUrl = DEFAULT_API_BASE_URL,
  signal?: AbortSignal
): Promise<AnalyzeResult> {
  const form = new FormData();
  form.append("reference", payload.reference);
  form.append("performance", payload.performance);
  form.append("use_subseq", String(payload.use_subseq));

  if (payload.ref_start !== undefined) {
    form.append("ref_start", String(payload.ref_start));
  }
  if (payload.ref_end !== undefined) {
    form.append("ref_end", String(payload.ref_end));
  }
  if (payload.ref_bar_start !== undefined) {
    form.append("ref_bar_start", String(payload.ref_bar_start));
  }
  if (payload.ref_bar_end !== undefined) {
    form.append("ref_bar_end", String(payload.ref_bar_end));
  }
  if (payload.perf_start !== undefined) {
    form.append("perf_start", String(payload.perf_start));
  }
  if (payload.perf_end !== undefined) {
    form.append("perf_end", String(payload.perf_end));
  }
  if (payload.beats_per_bar !== undefined) {
    form.append("beats_per_bar", String(payload.beats_per_bar));
  }
  if (payload.bpm_override !== undefined) {
    form.append("bpm_override", String(payload.bpm_override));
  }
  if (payload.bar1_start_sec !== undefined) {
    form.append("bar1_start_sec", String(payload.bar1_start_sec));
  }
  if (payload.exclude_ref_ranges && payload.exclude_ref_ranges.length > 0) {
    form.append(
      "exclude_ref_ranges",
      JSON.stringify(payload.exclude_ref_ranges)
    );
  }
  if (typeof payload.auto_exclude_arrangement === "boolean") {
    form.append(
      "auto_exclude_arrangement",
      String(payload.auto_exclude_arrangement)
    );
  }

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/analyze`, {
      method: "POST",
      body: form,
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new Error(
      `백엔드 서버(${baseUrl}/analyze)에 연결할 수 없습니다. FastAPI 서버가 실행 중인지 확인하거나 상단의 데모 모드를 사용하세요.`
    );
  }

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new Error(`분석 요청 실패 (${response.status}): ${detail}`);
  }

  const json: unknown = await response.json();
  return assertAnalyzeResult(json);
}

export async function requestFeedback(
  result: AnalyzeResult,
  baseUrl = DEFAULT_API_BASE_URL,
  signal?: AbortSignal
): Promise<FeedbackResponse> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(result),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new Error(
      `백엔드 서버(${baseUrl}/feedback)에 연결할 수 없습니다. FastAPI 서버가 실행 중인지 확인하세요.`
    );
  }

  if (!response.ok) {
    const detail = await readErrorDetail(response);
    throw new Error(`피드백 생성 실패 (${response.status}): ${detail}`);
  }

  const json: unknown = await response.json();
  if (
    !isRecord(json) ||
    typeof json.feedback !== "string" ||
    typeof json.model !== "string" ||
    typeof json.provider !== "string" ||
    typeof json.flagged_sections_count !== "number" ||
    typeof json.low_coverage_warning !== "boolean"
  ) {
    throw new Error("피드백 응답 형식이 올바르지 않습니다.");
  }
  return json as unknown as FeedbackResponse;
}
