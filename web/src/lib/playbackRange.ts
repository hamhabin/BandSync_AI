/**
 * Issue #5: 마디 ↔ 두 음원의 실제 재생 시각 변환.
 *
 * - 분석 결과 시각(bars.ref_*, events.t_ref / t_perf)은 각 음원의 분석 구간 시작을 0으로 둔
 *   상대 시각이다. 원본 파일 위치 = meta.{ref|perf}.range[0] + 상대 시각.
 * - 원곡 마디 시각: bars[n].ref_start / ref_end (구간 목록의 "원본 m:ss" 표시와 같은 계산).
 * - 합주 마디 시각: 엔진이 bars에 perf_start / perf_end를 넣어 주면 그대로 쓰고,
 *   아직 없으면 매칭 박자(events.t_ref → t_perf)를 선형 보간해 추정한다.
 *   (엔진의 map_ref_to_perf 결과를 결과 JSON에 추가하는 작업은 팀원 A 담당 — 추가되면 자동으로 그 값을 사용)
 */
import type { AnalyzeResult, BarBoundary, MatchedEvent, SectionMetrics } from "../types/analyze";
import { getSectionTimeRange } from "./analysis";

export type Track = "ref" | "perf";

/** 한 마디의 두 음원 위치 (원본 파일 기준 초) */
export interface BarTime {
  bar: number;
  ref: [number, number];
  perf: [number, number];
}

export interface BarTimeline {
  bars: BarTime[];
  /** 합주 마디 시각이 엔진 값이 아니라 프런트 추정값인지 */
  perfEstimated: boolean;
}

export interface TimeRange {
  startSec: number;
  endSec: number;
}

export interface CompareRange {
  ref: TimeRange;
  perf: TimeRange;
}

type BarWithPerf = BarBoundary & { perf_start?: number; perf_end?: number };

/** 매칭 박자로 기준 상대 시각 → 합주 상대 시각 환산 */
export function mapRefToPerf(tRef: number, events: MatchedEvent[], result: AnalyzeResult): number {
  const pts = events
    .filter((e) => Number.isFinite(e.t_ref) && Number.isFinite(e.t_perf))
    .slice()
    .sort((a, b) => a.t_ref - b.t_ref);

  if (pts.length === 0) {
    const refSpan = result.meta.ref.range[1] - result.meta.ref.range[0];
    const perfSpan = result.meta.perf.range[1] - result.meta.perf.range[0];
    return refSpan > 0 && perfSpan > 0 ? (tRef * perfSpan) / refSpan : tRef;
  }

  const first = pts[0];
  const last = pts[pts.length - 1];
  if (tRef <= first.t_ref) return Math.max(0, tRef + (first.t_perf - first.t_ref));
  if (tRef >= last.t_ref) return Math.max(0, tRef + (last.t_perf - last.t_ref));

  let lo = 0;
  let hi = pts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (pts[mid].t_ref <= tRef) lo = mid;
    else hi = mid;
  }
  const a = pts[lo];
  const b = pts[hi];
  const span = b.t_ref - a.t_ref;
  if (span <= 0) return a.t_perf;
  return a.t_perf + ((tRef - a.t_ref) / span) * (b.t_perf - a.t_perf);
}

/** 곡 전체 마디별 두 음원 위치 */
export function buildBarTimeline(result: AnalyzeResult): BarTimeline {
  const refOrigin = result.meta.ref.range[0];
  const perfOrigin = result.meta.perf.range[0];
  const sorted = [...(result.bars as BarWithPerf[])].sort((a, b) => a.bar - b.bar);
  const hasEnginePerf = sorted.length > 0 && sorted.every(
    (b) => Number.isFinite(b.perf_start) && Number.isFinite(b.perf_end),
  );

  let prevPerfEnd = 0;
  const bars: BarTime[] = sorted.map((b) => {
    let ps: number;
    let pe: number;
    if (hasEnginePerf) {
      ps = b.perf_start as number;
      pe = b.perf_end as number;
    } else {
      ps = mapRefToPerf(b.ref_start, result.events, result);
      pe = mapRefToPerf(b.ref_end, result.events, result);
    }
    // 단조성 보장 (추정값이 겹치거나 뒤집히지 않도록)
    ps = Math.max(ps, prevPerfEnd);
    pe = Math.max(pe, ps + 0.05);
    prevPerfEnd = pe;
    return {
      bar: b.bar,
      ref: [refOrigin + b.ref_start, refOrigin + b.ref_end],
      perf: [perfOrigin + ps, perfOrigin + pe],
    };
  });

  return { bars, perfEstimated: !hasEnginePerf };
}

/** t초가 들어 있는 마디의 인덱스. 마디 밖이면 -1 */
export function findBarIndex(tl: BarTimeline, track: Track, t: number): number {
  const bars = tl.bars;
  let lo = 0;
  let hi = bars.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [s, e] = bars[mid][track];
    if (t < s) hi = mid - 1;
    else if (t >= e) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** 한 음원의 t초를 다른 음원의 같은 음악적 위치로 변환 (마디 안의 비율 유지) */
export function convertTime(tl: BarTimeline, from: Track, to: Track, t: number): number {
  if (from === to || tl.bars.length === 0) return t;
  const bars = tl.bars;
  const first = bars[0];
  const last = bars[bars.length - 1];
  if (t < first[from][0]) return Math.max(0, first[to][0] - (first[from][0] - t));
  if (t >= last[from][1]) return last[to][1] + (t - last[from][1]);

  let i = findBarIndex(tl, from, t);
  if (i < 0) {
    // 마디 사이 틈: 다음 마디 시작으로
    i = bars.findIndex((b) => b[from][0] > t);
    return i >= 0 ? bars[i][to][0] : t;
  }
  const [fs, fe] = bars[i][from];
  const [ts, te] = bars[i][to];
  const frac = fe > fs ? (t - fs) / (fe - fs) : 0;
  return ts + frac * (te - ts);
}

/** 마디 번호 범위 → 한 음원의 [시작, 끝] (원본 파일 기준 초) */
export function barRangeTime(
  tl: BarTimeline,
  track: Track,
  barStart: number,
  barEnd: number,
): [number, number] | null {
  const inRange = tl.bars.filter((b) => b.bar >= barStart && b.bar <= barEnd);
  if (inRange.length === 0) return null;
  return [inRange[0][track][0], inRange[inRange.length - 1][track][1]];
}

/** 문제 구간 → 두 음원의 재생 구간 (원본 파일 기준 초). 계산할 수 없으면 null */
export function getSectionPlaybackRange(
  section: SectionMetrics,
  result: AnalyzeResult,
): CompareRange | null {
  const tl = buildBarTimeline(result);
  const ref = barRangeTime(tl, "ref", section.bar_start, section.bar_end);
  const perf = barRangeTime(tl, "perf", section.bar_start, section.bar_end);
  if (ref && perf) {
    return {
      ref: { startSec: ref[0], endSec: ref[1] },
      perf: { startSec: perf[0], endSec: perf[1] },
    };
  }
  const r = getSectionTimeRange(section, result.bars, result);
  if (!r) return null;
  const refOrigin = result.meta.ref.range[0];
  const perfOrigin = result.meta.perf.range[0];
  const ps = mapRefToPerf(r[0], result.events, result);
  const pe = Math.max(ps + 0.1, mapRefToPerf(r[1], result.events, result));
  return {
    ref: { startSec: refOrigin + r[0], endSec: refOrigin + r[1] },
    perf: { startSec: perfOrigin + ps, endSec: perfOrigin + pe },
  };
}
