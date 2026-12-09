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
    case "no_onsets":
      return "측정 불가 (박자 없음)";
    case "arrangement_diff":
      return "편곡 차이 (제외됨)";
  }
}

/**
 * Informational flags mark sections that were NOT evaluated (silence/break or
 * arrangement difference). They must not count as "problem" sections (#2, #3).
 */
/** "5–8마디", or "16마디" when a group is a single bar (#8). */
export function formatBarRange(barStart: number, barEnd: number): string {
  return barStart === barEnd ? `${barStart}마디` : `${barStart}–${barEnd}마디`;
}

export function isInformationalFlag(flag: SectionFlag): boolean {
  return flag === "no_onsets" || flag === "arrangement_diff";
}

/** True when a section has at least one real problem flag (timing / tempo / low_coverage). */
export function hasProblemFlag(sec: SectionMetrics): boolean {
  return sec.flags.some((flag) => !isInformationalFlag(flag));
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

/** Find the bar containing time `t` (with tiny edge tolerance). */
export function findBarAtTime(
  bars: BarBoundary[],
  t: number
): BarBoundary | null {
  if (bars.length === 0 || !Number.isFinite(t)) return null;
  for (const b of bars) {
    if (t >= b.ref_start - 1e-4 && t <= b.ref_end + 1e-4) {
      return b;
    }
  }
  // If slightly outside first/last bar, return nearest only if within 0.5s
  const first = bars[0]!;
  if (t < first.ref_start && first.ref_start - t <= 0.5) return first;
  const last = bars[bars.length - 1]!;
  if (t > last.ref_end && t - last.ref_end <= 0.5) return last;
  return null;
}

/** Express a millisecond offset as an intuitive fraction/multiple of a 16th note. */
export function describeSixteenthRatio(
  ms: number | null,
  bpmRef: number
): string | null {
  if (ms === null || !Number.isFinite(ms)) return null;
  const sixteenthMs = getSixteenthNoteMs(bpmRef);
  if (!(sixteenthMs > 0)) return null;
  const ratio = Math.abs(ms) / sixteenthMs;

  if (ratio < 0.05) {
    return "16분음표의 5% 미만";
  }
  if (ratio >= 1.0) {
    return `16분음표 약 ${ratio.toFixed(1)}칸`;
  }
  const pct = Math.round(ratio * 100);
  if (ratio < 0.25) {
    const denom = Math.max(4, Math.round(1 / ratio));
    return `16분음표의 약 ${pct}% (약 1/${denom})`;
  }
  return `16분음표의 약 ${pct}%`;
}

/** Compare RMSE against MAE with both relative and absolute guards against small-MAE false positives. */
export function describeRmseVsMae(
  maeMs: number | null,
  rmseMs: number | null
): string {
  if (
    maeMs === null ||
    rmseMs === null ||
    !Number.isFinite(maeMs) ||
    !Number.isFinite(rmseMs)
  ) {
    return "크게 튄 박자가 많을수록 상승";
  }
  const diff = rmseMs - maeMs;
  const ratio = maeMs > 1 ? rmseMs / maeMs : 1;

  if (diff >= 6 && ratio >= 1.35) {
    return "평균보다 크게 튄 박자가 간헐적으로 포함됨";
  }
  if (diff >= 3 && ratio >= 1.18) {
    return "일부 박자에 다소 큰 편차가 섞여 있음";
  }
  return "평균(MAE)과 큰 차이 없음 · 편차가 고르게 분포";
}

/** Deterministic 1-line objective summary for a 4-bar section card (SPEC §9 neutral tone). */
export function describeSectionSummary(
  sec: SectionMetrics,
  thresholds: DisplayThresholds
): string {
  const hasLowCov = sec.flags.includes("low_coverage");
  const hasNoOnsets = sec.flags.includes("no_onsets");
  const hasArrDiff = sec.flags.includes("arrangement_diff");
  const hasTempo = sec.flags.includes("tempo");
  const hasTiming = sec.flags.includes("timing");

  const tempoWord =
    sec.tempo_dev_pct !== null && Number.isFinite(sec.tempo_dev_pct)
      ? `${Math.abs(sec.tempo_dev_pct).toFixed(1)}% ${sec.tempo_dev_pct > 0 ? "빠름" : "느림"}`
      : null;

  if (hasArrDiff && !hasTempo && !hasTiming) {
    return "편곡 차이 또는 제외 지정으로 인해 템포·박자 평가에서 제외된 구간입니다.";
  }
  if (hasNoOnsets && !hasTempo && !hasTiming) {
    return "기준 음원에서 감지된 박자가 없는 무음·브레이크 구간입니다 (측정 불가).";
  }

  if (hasLowCov) {
    const covPct = (sec.coverage * 100).toFixed(0);
    const extras: string[] = [];
    if (hasTempo && tempoWord) extras.push(`템포 ${tempoWord}`);
    if (hasTiming && sec.mae_ms !== null) {
      extras.push(`박자 평균 ${sec.mae_ms.toFixed(0)}ms`);
    }
    const suffix = extras.length > 0 ? ` (참고: ${extras.join(", ")})` : "";
    return `매칭률 ${covPct}%로 낮아 이 구간 수치의 참고 신뢰도가 떨어질 수 있습니다${suffix}.`;
  }

  if (hasTempo && hasTiming) {
    return `원곡 대비 속도가 ${tempoWord ?? "기준 초과"}이고, 개별 박자도 기준(±${thresholds.flagDeltaMs}ms)을 벗어남`;
  }
  if (hasTempo) {
    return `원곡 대비 속도가 ${tempoWord ?? "기준 초과"} (개별 박자 흔들림은 기준 범위 내)`;
  }
  if (hasTiming) {
    return `전체 속도는 기준 범위 내이나 개별 박자 편차가 ±${thresholds.flagDeltaMs}ms를 초과함`;
  }
  return `속도와 개별 박자 모두 기준 범위(±${thresholds.flagTempoPct}%, ±${thresholds.flagDeltaMs}ms) 내`;
}

/** Deterministic 1-2 sentence plain-language overview for non-statisticians (SPEC §9 compliant). */
export function buildPlainOverview(
  result: AnalyzeResult,
  /** Section to name first; pass the top practice guide so every summary agrees (#10). */
  preferredTop?: SectionMetrics | null
): string {
  const { summary, meta, sections } = result;
  const thresholds = getThresholds(result);
  const lowCov = hasGlobalLowCoverage(result);
  const parts: string[] = [];

  if (lowCov) {
    parts.push(
      `전체 박자 매칭률이 ${formatCoverage(summary.coverage)}로 권장 기준(${(thresholds.minCoverage * 100).toFixed(0)}%) 미만이어서 아래 수치의 참고 신뢰도가 낮을 수 있습니다.`
    );
  }

  const hasTempo =
    summary.tempo_dev_pct !== null && Number.isFinite(summary.tempo_dev_pct);
  const hasMae = summary.mae_ms !== null && Number.isFinite(summary.mae_ms);

  if (!hasTempo && !hasMae) {
    parts.push(
      "비교 가능한 박자 데이터가 부족해 전체 템포·박자 참고 지표를 계산하지 못했습니다."
    );
    return parts.join(" ");
  }

  const metricClauses: string[] = [];
  if (hasTempo && summary.tempo_dev_pct !== null) {
    const perfBpm = getPerfBpm(meta.bpm_ref, summary.tempo_dev_pct);
    if (Math.abs(summary.tempo_dev_pct) < 0.3) {
      metricClauses.push(
        `기준 음원(${meta.bpm_ref.toFixed(1)} BPM)과 거의 같은 속도로 연주되었고`
      );
    } else {
      const dir = summary.tempo_dev_pct > 0 ? "빠르게" : "느리게";
      const bpmNote = perfBpm !== null ? ` (약 ${perfBpm.toFixed(1)} BPM)` : "";
      metricClauses.push(
        `기준 음원(${meta.bpm_ref.toFixed(1)} BPM) 대비 전체 속도가 약 ${Math.abs(summary.tempo_dev_pct).toFixed(1)}% ${dir}${bpmNote} 나타났으며`
      );
    }
  }

  if (hasMae && summary.mae_ms !== null) {
    const ratioDesc = describeSixteenthRatio(summary.mae_ms, meta.bpm_ref);
    const ratioNote = ratioDesc ? ` (${ratioDesc})` : "";
    metricClauses.push(
      `개별 박자는 평균 ${summary.mae_ms.toFixed(1)}ms${ratioNote} 차이를 보였습니다.`
    );
  } else if (metricClauses.length > 0) {
    metricClauses[0] = metricClauses[0]!.replace(/(연주되었고|나타났으며)$/, "나타났습니다.");
  }

  if (metricClauses.length > 0) {
    parts.push(metricClauses.join(" "));
  }

  const flagged = sections.filter(
    (s) => s.flags.includes("tempo") || s.flags.includes("timing")
  );
  if (flagged.length > 0) {
    const preferred =
      preferredTop && flagged.some((s) => sectionKey(s) === sectionKey(preferredTop))
        ? preferredTop
        : null;
    const top = preferred ?? [...flagged].sort((a, b) => {
      const scoreA =
        (a.flags.includes("timing") ? 2 : 0) +
        (a.flags.includes("tempo") ? 1 : 0) +
        (a.mae_ms ?? 0) / 100;
      const scoreB =
        (b.flags.includes("timing") ? 2 : 0) +
        (b.flags.includes("tempo") ? 1 : 0) +
        (b.mae_ms ?? 0) / 100;
      return scoreB - scoreA;
    })[0]!;
    const reasons: string[] = [];
    if (top.flags.includes("tempo") && top.tempo_dev_pct !== null) {
      reasons.push(`템포 이탈(${formatPct(top.tempo_dev_pct, true)})`);
    }
    if (top.flags.includes("timing") && top.mae_ms !== null) {
      reasons.push(`박자 편차(${top.mae_ms.toFixed(1)}ms)`);
    }
    const reasonPhrase =
      reasons.length === 2
        ? `${reasons[0]}과 ${reasons[1]}가`
        : top.flags.includes("timing")
          ? `${reasons[0]}가`
          : `${reasons[0]}이`;
    parts.push(
      `기준을 벗어난 구간은 ${flagged.length}곳이며, 특히 ${formatBarRange(top.bar_start, top.bar_end)}에서 ${reasonPhrase} 관찰되었습니다.`
    );
  } else if (sections.length > 0 && !lowCov) {
    parts.push(
      `모든 구간이 기준 범위(±${thresholds.flagTempoPct}%, ±${thresholds.flagDeltaMs}ms) 안에 머물렀습니다.`
    );
  }

  return parts.join(" ");
}
