import type {
  AnalyzeResult,
  BarBoundary,
  SectionFlag,
  SectionMetrics,
} from "../types/analyze";

/**
 * Fallback defaults matching SPEC.md Section 4 (engine/config.py)
 * used only when meta.params omits a threshold key.
 */
export const SPEC_FALLBACK_THRESHOLDS = {
  flag_delta_ms: 50.0,
  flag_tempo_pct: 5.0,
  min_coverage: 0.6,
  match_window_ms: 70.0,
} as const;

export interface DisplayThresholds {
  flagDeltaMs: number;
  flagTempoPct: number;
  minCoverage: number;
  matchWindowMs: number;
}

export function getThresholds(result: AnalyzeResult): DisplayThresholds {
  const { params } = result.meta;
  return {
    flagDeltaMs:
      typeof params.flag_delta_ms === "number" &&
      Number.isFinite(params.flag_delta_ms)
        ? params.flag_delta_ms
        : SPEC_FALLBACK_THRESHOLDS.flag_delta_ms,
    flagTempoPct:
      typeof params.flag_tempo_pct === "number" &&
      Number.isFinite(params.flag_tempo_pct)
        ? params.flag_tempo_pct
        : SPEC_FALLBACK_THRESHOLDS.flag_tempo_pct,
    minCoverage:
      typeof params.min_coverage === "number" &&
      Number.isFinite(params.min_coverage)
        ? params.min_coverage
        : SPEC_FALLBACK_THRESHOLDS.min_coverage,
    matchWindowMs:
      typeof params.match_window_ms === "number" &&
      Number.isFinite(params.match_window_ms)
        ? params.match_window_ms
        : SPEC_FALLBACK_THRESHOLDS.match_window_ms,
  };
}

export function getTimelineBounds(result: AnalyzeResult): [number, number] {
  let minT = 0;
  let maxT = Number.NEGATIVE_INFINITY;
  let hasAny = false;

  const visit = (t: number) => {
    if (!Number.isFinite(t)) return;
    hasAny = true;
    if (t < minT) minT = t;
    if (t > maxT) maxT = t;
  };

  for (const bar of result.bars) {
    visit(bar.ref_start);
    visit(bar.ref_end);
  }
  for (const tp of result.tempo) {
    visit(tp.ref_center_sec);
  }
  for (const ev of result.events) {
    visit(ev.t_ref);
  }
  for (const t of result.unmatched_ref) {
    visit(t);
  }

  if (!hasAny) {
    const analyzedSpan = result.meta.ref.range[1] - result.meta.ref.range[0];
    return [0, Math.max(analyzedSpan > 0 ? analyzedSpan : result.meta.ref.duration_sec, 1)];
  }

  return [minT, Math.max(maxT, minT + 1)];
}

export function getSectionTimeRange(
  section: SectionMetrics,
  bars: BarBoundary[],
  result?: AnalyzeResult
): [number, number] | null {
  const byBar = new Map<number, BarBoundary>();
  for (const b of bars) {
    byBar.set(b.bar, b);
  }

  const startBar = byBar.get(section.bar_start);
  const endBar = byBar.get(section.bar_end);
  if (startBar && endBar) {
    return [startBar.ref_start, Math.max(endBar.ref_end, startBar.ref_start + 0.1)];
  }

  let minBarT = Number.POSITIVE_INFINITY;
  let maxBarT = Number.NEGATIVE_INFINITY;
  for (const b of bars) {
    if (b.bar >= section.bar_start && b.bar <= section.bar_end) {
      if (b.ref_start < minBarT) minBarT = b.ref_start;
      if (b.ref_end > maxBarT) maxBarT = b.ref_end;
    }
  }
  if (Number.isFinite(minBarT) && Number.isFinite(maxBarT)) {
    return [minBarT, Math.max(maxBarT, minBarT + 0.1)];
  }

  if (result) {
    let minEvT = Number.POSITIVE_INFINITY;
    let maxEvT = Number.NEGATIVE_INFINITY;
    for (const e of result.events) {
      if (e.bar >= section.bar_start && e.bar <= section.bar_end) {
        if (e.t_ref < minEvT) minEvT = e.t_ref;
        if (e.t_ref > maxEvT) maxEvT = e.t_ref;
      }
    }
    if (Number.isFinite(minEvT) && Number.isFinite(maxEvT)) {
      return [Math.max(0, minEvT - 0.5), maxEvT + 0.5];
    }
  }

  return null;
}

export interface MergedInterval {
  start: number;
  end: number;
}

/** Merge overlapping/touching [start, end] intervals to avoid muddy stacked alpha. */
export function mergeIntervals(ranges: [number, number][]): MergedInterval[] {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const merged: MergedInterval[] = [{ start: sorted[0][0], end: sorted[0][1] }];

  for (let i = 1; i < sorted.length; i += 1) {
    const [s, e] = sorted[i];
    const last = merged[merged.length - 1];
    if (s <= last.end + 1e-6) {
      if (e > last.end) last.end = e;
    } else {
      merged.push({ start: s, end: e });
    }
  }
  return merged;
}

export function getPaddedZoomRange(
  sectionRange: [number, number],
  fullBounds: [number, number]
): [number, number] {
  const span = Math.max(sectionRange[1] - sectionRange[0], 0.5);
  const pad = Math.min(Math.max(span * 0.08, 0.25), 1.5);
  const start = Math.max(fullBounds[0], sectionRange[0] - pad);
  const end = Math.min(fullBounds[1], sectionRange[1] + pad);
  return [start, Math.max(end, start + 0.5)];
}

export function sectionKey(
  section: Pick<SectionMetrics, "bar_start" | "bar_end">
): string {
  return `${section.bar_start}-${section.bar_end}`;
}

export function hasGlobalLowCoverage(result: AnalyzeResult): boolean {
  const { minCoverage } = getThresholds(result);
  return (
    result.warnings.includes("low_coverage") ||
    result.summary.coverage < minCoverage
  );
}

export function getWarningMessage(code: string): string {
  switch (code) {
    case "low_coverage":
      return "박자 매칭률이 기준치보다 낮아 수치 신뢰도가 떨어질 수 있습니다.";
    case "subseq_fallback_ref_longer_than_perf":
      return "합주 녹음이 기준 음원(원곡)보다 짧아 카운트인 자동 건너뛰기 대신 전체 구간 정렬로 분석했습니다.";
    default:
      return code;
  }
}

export function getFlagLabel(flag: SectionFlag): string {
  switch (flag) {
    case "timing":
      return "박자 흔들림 초과";
    case "tempo":
      return "템포 이탈";
    case "low_coverage":
      return "매칭률 낮음 (참고 주의)";
  }
}

export function getPerfBpm(
  bpmRef: number,
  tempoDevPct: number | null
): number | null {
  if (
    !Number.isFinite(bpmRef) ||
    bpmRef <= 0 ||
    tempoDevPct === null ||
    !Number.isFinite(tempoDevPct)
  ) {
    return null;
  }
  return bpmRef * (1 + tempoDevPct / 100);
}

export function getSixteenthNoteMs(bpmRef: number): number {
  if (!Number.isFinite(bpmRef) || bpmRef <= 0) return 125;
  return 60000 / bpmRef / 4;
}

export function getTempoDirectionWord(tempoDevPct: number | null): string {
  if (tempoDevPct === null || !Number.isFinite(tempoDevPct)) return "";
  if (Math.abs(tempoDevPct) < 0.1) return "기준 음원과 거의 같음";
  return tempoDevPct > 0 ? "기준보다 빠름" : "기준보다 느림";
}

export function getDeltaDirectionWord(deltaMs: number): string {
  if (!Number.isFinite(deltaMs)) return "";
  if (Math.abs(deltaMs) < 0.5) return "정박 근접";
  return deltaMs > 0 ? "늦음/밀림" : "빠름/앞섬";
}

export function formatMs(value: number | null, signed = false): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const prefix = signed && value > 0 ? "+" : "";
  return `${prefix}${value.toFixed(1)} ms`;
}

export function formatPct(value: number | null, signed = false): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const prefix = signed && value > 0 ? "+" : "";
  return `${prefix}${value.toFixed(2)}%`;
}

export function formatCoverage(coverage: number): string {
  if (!Number.isFinite(coverage)) return "—";
  return `${(coverage * 100).toFixed(1)}%`;
}

export function formatClock(sec: number, showTenths = false): string {
  if (!Number.isFinite(sec)) return "—";
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const rem = clamped - mins * 60;
  const secStr = showTenths
    ? rem.toFixed(1).padStart(4, "0")
    : Math.floor(rem).toString().padStart(2, "0");
  return `${mins}:${secStr}`;
}

export function formatSec(sec: number): string {
  if (!Number.isFinite(sec)) return "—";
  if (sec >= 60) {
    return `${formatClock(sec)} (${sec.toFixed(1)}초)`;
  }
  return `${sec.toFixed(1)}초`;
}
