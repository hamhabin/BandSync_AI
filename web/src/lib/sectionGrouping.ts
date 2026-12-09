import { useCallback, useState } from "react";
import { getThresholds, mergeIntervals } from "./analysis";
import type {
  AnalyzeResult,
  BarBoundary,
  SectionFlag,
  SectionMetrics,
} from "../types/analyze";

/**
 * Issue #8: show analysis results in non-overlapping groups of N bars chosen by the user.
 *
 * The engine still computes 4-bar windows sliding by 1 bar (accuracy is unchanged).
 * A group that equals an engine window touched by an exclusion is shown with the engine's
 * own section; every other group is re-aggregated here:
 * - timing (MAE/RMSE/SD/coverage): recomputed from matched events + unmatched ref onsets,
 *   using the same time-window rules as engine/metrics.py (pickup onsets go to the first
 *   group, the last group is end-inclusive).
 * - tempo: mean of the engine's 4-bar tempo ratios `r` lying fully inside the group (a 4-bar
 *   group equals the engine window exactly); shorter groups use an overlap-weighted mean,
 *   then converted with (1/r - 1) * 100.
 * - flags: same thresholds as the engine (meta.params). Silence / arrangement-difference
 *   flags follow the engine rules using result.arrangement_diffs.
 */

export const SECTION_GROUP_STORAGE_KEY = "bandsync.sectionGroupBars.v1";
export const DEFAULT_SECTION_GROUP_BARS = 4;

function readStoredGroupBars(): number {
  if (typeof window === "undefined") return DEFAULT_SECTION_GROUP_BARS;
  try {
    const raw = window.localStorage.getItem(SECTION_GROUP_STORAGE_KEY);
    const n = raw === null ? NaN : Number(raw);
    return Number.isInteger(n) && n >= 1 ? n : DEFAULT_SECTION_GROUP_BARS;
  } catch {
    return DEFAULT_SECTION_GROUP_BARS;
  }
}

/** Persisted group size (bars). Not clamped here: each song clamps it to its own bar count. */
export function useSectionGroupBars(): [number, (bars: number) => void] {
  const [groupBars, setGroupBarsState] = useState<number>(readStoredGroupBars);
  const setGroupBars = useCallback((bars: number) => {
    setGroupBarsState(bars);
    try {
      window.localStorage.setItem(SECTION_GROUP_STORAGE_KEY, String(bars));
    } catch {
      // storage unavailable (private mode etc.): keep in-memory value only
    }
  }, []);
  return [groupBars, setGroupBars];
}

export type GroupBarsValidation =
  | { ok: true; value: number }
  | { ok: false; message: string };

/** Validate the raw text typed by the user: integer between 1 and `totalBars`. */
export function validateGroupBarsInput(
  raw: string,
  totalBars: number
): GroupBarsValidation {
  const text = raw.trim();
  if (text === "") {
    return { ok: false, message: "묶을 마디 수를 입력해 주세요." };
  }
  if (!/^\d+$/.test(text)) {
    return { ok: false, message: "1 이상의 정수(숫자)만 입력할 수 있습니다." };
  }
  const value = Number(text);
  if (value < 1) {
    return { ok: false, message: "1마디 이상으로 입력해 주세요." };
  }
  if (value > totalBars) {
    return {
      ok: false,
      message: `이 곡은 전체 ${totalBars}마디라 ${totalBars} 이하로 입력해 주세요.`,
    };
  }
  return { ok: true, value };
}

/** Group size actually used for a song: the stored value capped at the song's bar count. */
export function effectiveGroupBars(groupBars: number, totalBars: number): number {
  if (totalBars <= 0) return groupBars;
  return Math.min(Math.max(1, Math.floor(groupBars)), totalBars);
}

function deltaStats(
  deltas: number[]
): [number | null, number | null, number | null] {
  if (deltas.length === 0) return [null, null, null];
  const n = deltas.length;
  const mae = deltas.reduce((acc, d) => acc + Math.abs(d), 0) / n;
  const rmse = Math.sqrt(deltas.reduce((acc, d) => acc + d * d, 0) / n);
  const mean = deltas.reduce((acc, d) => acc + d, 0) / n;
  // engine default sd_ddof = 0 (population SD)
  const sd = Math.sqrt(deltas.reduce((acc, d) => acc + (d - mean) ** 2, 0) / n);
  return [mae, rmse, sd];
}

function overlapSec(a0: number, a1: number, b0: number, b1: number): number {
  return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

/**
 * Ref ranges the engine most likely excluded automatically (engine/arrangement.py):
 * a detected difference counts as excluded only when no ref onset survived inside it.
 */
function estimateExcludedRanges(result: AnalyzeResult): [number, number][] {
  const diffs = result.arrangement_diffs ?? [];
  if (diffs.length === 0) return [];
  const onsetTimes = [
    ...result.events.map((e) => e.t_ref),
    ...result.unmatched_ref,
  ];
  const lastBar = result.bars[result.bars.length - 1];
  const activeDur = lastBar
    ? lastBar.ref_end
    : result.meta.ref.range[1] - result.meta.ref.range[0];

  const ranges: [number, number][] = [];
  for (const d of diffs) {
    let range: [number, number] | null = null;
    if (d.kind === "ref_only" || d.kind === "mismatch") {
      if (d.ref_end > d.ref_start) range = [d.ref_start, d.ref_end];
    } else if (d.ref_start > 0.25 && d.ref_start < activeDur - 0.25) {
      range = [Math.max(0, d.ref_start - 0.15), Math.min(activeDur, d.ref_end + 0.15)];
    }
    if (!range) continue;
    const [r0, r1] = range;
    const hasOnsetInside = onsetTimes.some((t) => t > r0 && t < r1);
    if (!hasOnsetInside) ranges.push(range);
  }
  return ranges;
}

/**
 * User exclusions (exclude_ref_ranges) are not in the result JSON. The engine drops every ref
 * onset inside an excluded range and tags each window overlapping one with "arrangement_diff",
 * so an onset-free gap of a bar or more, surrounded only by tagged windows, was excluded.
 * ponytail: heuristic, blind to exclusions shorter than one bar; use the real ranges once
 * the result JSON carries them.
 */
function inferExcludedGaps(
  result: AnalyzeResult,
  bars: BarBoundary[]
): [number, number][] {
  const barTimes = new Map(bars.map((b) => [b.bar, b]));
  const barSec = bars[0].ref_end - bars[0].ref_start;
  const onsets = [...result.events.map((e) => e.t_ref), ...result.unmatched_ref].sort(
    (a, b) => a - b
  );
  const edges = [bars[0].ref_start, ...onsets, bars[bars.length - 1].ref_end];

  const gaps: [number, number][] = [];
  for (let i = 1; i < edges.length; i += 1) {
    const [a, b] = [edges[i - 1], edges[i]];
    if (b - a < barSec) continue;
    // A gap can join a natural silence to an exclusion, so judge each bar piece on its own.
    for (const bar of bars) {
      const piece: [number, number] = [Math.max(a, bar.ref_start), Math.min(b, bar.ref_end)];
      if (piece[1] <= piece[0]) continue;
      const mid = (piece[0] + piece[1]) / 2;
      const around = result.sections.filter(
        (sec) =>
          (barTimes.get(sec.bar_start)?.ref_start ?? Infinity) <= mid &&
          mid < (barTimes.get(sec.bar_end)?.ref_end ?? -Infinity)
      );
      if (around.length > 0 && around.every((sec) => sec.flags.includes("arrangement_diff"))) {
        gaps.push(piece);
      }
    }
  }
  return gaps;
}

interface GroupWindow {
  barStart: number;
  barEnd: number;
  tStart: number;
  tEnd: number;
  isFirst: boolean;
  isLast: boolean;
}

function buildGroupWindows(bars: BarBoundary[], size: number): GroupWindow[] {
  const windows: GroupWindow[] = [];
  for (let i = 0; i < bars.length; i += size) {
    const j = Math.min(i + size, bars.length) - 1;
    windows.push({
      barStart: bars[i].bar,
      barEnd: bars[j].bar,
      tStart: bars[i].ref_start,
      tEnd: bars[j].ref_end,
      isFirst: i === 0,
      isLast: j === bars.length - 1,
    });
  }
  return windows;
}

/** Re-aggregate `result.sections` into non-overlapping groups of `groupBars` bars. */
export function groupSections(
  result: AnalyzeResult,
  groupBars: number
): SectionMetrics[] {
  const bars = [...result.bars].sort((a, b) => a.ref_start - b.ref_start);
  if (bars.length === 0) return result.sections;

  const size = effectiveGroupBars(groupBars, bars.length);
  const { flagDeltaMs, flagTempoPct, minCoverage } = getThresholds(result);
  const barTimes = new Map(bars.map((b) => [b.bar, b]));
  const excluded = estimateExcludedRanges(result);
  // Inferred gaps run from onset to onset, so they overshoot slightly: they only decide
  // whether a group is mostly excluded, not whether it merely touches an exclusion.
  const mostlyExcluded = mergeIntervals([...excluded, ...inferExcludedGaps(result, bars)]);
  const diffRanges = (result.arrangement_diffs ?? [])
    .filter((d) => d.kind === "ref_only" || d.kind === "mismatch")
    .map((d) => [d.ref_start, d.ref_end] as [number, number]);

  const inWindow = (t: number, w: GroupWindow) =>
    (w.isFirst || t >= w.tStart) && (w.isLast ? t <= w.tEnd : t < w.tEnd);

  return buildGroupWindows(bars, size).map((w) => {
    // Exact engine window touched by an exclusion: only the engine knows the real ranges,
    // so show its own section instead of re-aggregating.
    const own = result.sections.find(
      (sec) => sec.bar_start === w.barStart && sec.bar_end === w.barEnd
    );
    if (own?.flags.includes("arrangement_diff")) return own;

    // A group holding a whole engine window that has a tempo or timing problem and no exclusion
    // is never called excluded: that would hide a real problem behind the excluded half.
    const cleanProblems = result.sections.filter(
      (sec) =>
        sec.bar_start >= w.barStart &&
        sec.bar_end <= w.barEnd &&
        (sec.flags.includes("tempo") || sec.flags.includes("timing")) &&
        !sec.flags.includes("arrangement_diff")
    );
    const dur = Math.max(w.tEnd - w.tStart, 1e-6);
    const mostlyOut =
      mostlyExcluded.reduce(
        (acc, r) => acc + overlapSec(w.tStart, w.tEnd, r.start, r.end),
        0
      ) /
        dur >=
      0.5;
    const rescued = mostlyOut && cleanProblems.length > 0;
    const isExcluded = mostlyOut && !rescued;

    const groupEvents = result.events.filter((e) => inWindow(e.t_ref, w));
    const nUnmatched = result.unmatched_ref.filter((t) => inWindow(t, w)).length;
    const nRef = groupEvents.length + nUnmatched;
    const coverage = nRef > 0 ? Math.min(1, groupEvents.length / nRef) : 0;
    const [maeMean, rmse, sd] = deltaStats(groupEvents.map((e) => e.delta_ms));

    // Tempo: mean of the engine's window ratios r that lie fully inside the group.
    // Groups shorter than one engine window fall back to an overlap-weighted mean.
    // An excluded group, or one whose own windows have no tempo, is never filled from neighbours.
    let insideSum = 0;
    let insideAll = 0;
    let insideCount = 0;
    let rWeighted = 0;
    let rWeight = 0;
    for (const tp of result.tempo) {
      const s = barTimes.get(tp.bar_start);
      const e = barTimes.get(tp.bar_end);
      if (!s || !e) continue;
      const inside = s.ref_start >= w.tStart - 1e-6 && e.ref_end <= w.tEnd + 1e-6;
      if (inside) insideAll += 1;
      if (tp.r === null || !Number.isFinite(tp.r)) continue;
      if (inside) {
        insideSum += tp.r;
        insideCount += 1;
      }
      const ov = overlapSec(w.tStart, w.tEnd, s.ref_start, e.ref_end);
      if (ov > 0) {
        rWeighted += tp.r * ov;
        rWeight += ov;
      }
    }
    const rMean = isExcluded
      ? null
      : insideCount > 0
        ? insideSum / insideCount
        : insideAll === 0 && rWeight > 0
          ? rWeighted / rWeight
          : null;
    let tempoDev = rMean !== null && rMean > 1e-6 ? (1 / rMean - 1) * 100 : null;
    let mae = maeMean;
    if (rescued) {
      // The group average would dilute the problem that kept it from being excluded:
      // show the worst problem window's own values instead.
      for (const sec of cleanProblems) {
        const t = sec.tempo_dev_pct;
        if (sec.flags.includes("tempo") && t !== null && Math.abs(t) > Math.abs(tempoDev ?? 0)) {
          tempoDev = t;
        }
        const m = sec.mae_ms;
        if (sec.flags.includes("timing") && m !== null && m > (mae ?? 0)) mae = m;
      }
    }

    // Flags (same order and rules as engine/metrics.py)
    const exclOv = excluded.reduce(
      (acc, [a, b]) => acc + overlapSec(w.tStart, w.tEnd, a, b),
      0
    );
    const touchesArrDiff =
      exclOv > 0 ||
      diffRanges.some(([a, b]) => Math.min(w.tEnd, b) > Math.max(w.tStart, a) + 0.05);

    const flags: SectionFlag[] = [];
    if (isExcluded) {
      flags.push("arrangement_diff");
    } else {
      if (mae !== null && mae > flagDeltaMs) flags.push("timing");
      if (tempoDev !== null && Math.abs(tempoDev) > flagTempoPct) flags.push("tempo");
      if (nRef === 0) {
        flags.push(touchesArrDiff ? "arrangement_diff" : "no_onsets");
      } else if (coverage < minCoverage) {
        flags.push("low_coverage");
      }
      if (touchesArrDiff && !flags.includes("arrangement_diff")) {
        flags.push("arrangement_diff");
      }
    }

    return {
      bar_start: w.barStart,
      bar_end: w.barEnd,
      mae_ms: mae,
      rmse_ms: rmse,
      sd_ms: sd,
      coverage,
      tempo_dev_pct: tempoDev,
      flags,
    };
  });
}

/** Result whose `sections` are regrouped; every other field is the engine's, unchanged. */
export function withGroupedSections(
  result: AnalyzeResult,
  groupBars: number
): AnalyzeResult {
  if (result.bars.length === 0) return result;
  return { ...result, sections: groupSections(result, groupBars) };
}
