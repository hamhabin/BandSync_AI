/**
 * TypeScript contract synchronized 1:1 with engine/schema.py (SPEC.md Section 6).
 * Units: timestamps in sec, deviations in ms, tempo deviation in %.
 */

export type SectionFlag = "timing" | "tempo" | "low_coverage";

export interface AudioTrackMeta {
  filename: string;
  duration_sec: number;
  offset_sec: number;
  range: [number, number];
}

export interface AnalysisParams {
  sr?: number;
  onset_hop?: number;
  dtw_hop?: number;
  match_window_ms?: number;
  trend_pad_mode?: "reflect" | "odd" | string;
  flag_delta_ms?: number;
  flag_tempo_pct?: number;
  min_coverage?: number;
  [key: string]: unknown;
}

export interface AnalysisMeta {
  version: string;
  params: AnalysisParams;
  ref: AudioTrackMeta;
  perf: AudioTrackMeta;
  bpm_ref: number;
}

export interface SummaryMetrics {
  mae_ms: number | null;
  rmse_ms: number | null;
  sd_ms: number | null;
  coverage: number;
  tempo_dev_pct: number | null;
  n_ref_onsets: number;
  n_matched: number;
}

export interface BarBoundary {
  bar: number;
  ref_start: number;
  ref_end: number;
}

export interface TempoPoint {
  bar_start: number;
  bar_end: number;
  ref_center_sec: number;
  r: number | null;
  tempo_dev_pct: number | null;
}

export interface MatchedEvent {
  i: number;
  bar: number;
  t_ref: number;
  t_perf: number;
  dt_ms: number;
  trend_ms: number;
  delta_ms: number;
}

export interface SectionMetrics {
  bar_start: number;
  bar_end: number;
  mae_ms: number | null;
  rmse_ms: number | null;
  sd_ms: number | null;
  coverage: number;
  tempo_dev_pct: number | null;
  flags: SectionFlag[];
}

export interface AnalyzeResult {
  meta: AnalysisMeta;
  summary: SummaryMetrics;
  bars: BarBoundary[];
  tempo: TempoPoint[];
  events: MatchedEvent[];
  unmatched_ref: number[];
  sections: SectionMetrics[];
  warnings: string[];
}

/** Form payload for POST /analyze (SPEC.md Section 7). */
export interface AnalyzeRequestPayload {
  reference: File;
  performance: File;
  ref_start?: number;
  ref_end?: number;
  perf_start?: number;
  perf_end?: number;
  use_subseq: boolean;
}

/** Response payload for POST /feedback (SPEC.md Section 7 & 9, P1-1). */
export interface FeedbackResponse {
  feedback: string;
  model: string;
  provider: string;
  flagged_sections_count: number;
  low_coverage_warning: boolean;
}
