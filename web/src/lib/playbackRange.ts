/**
 * Issue #5: 문제 구간(마디 묶음)을 두 음원의 실제 재생 시간으로 바꾼다.
 *
 * - 분석 결과의 시간(bars.ref_*, events.t_ref / t_perf)은 각 음원의 분석 구간 시작을
 *   0으로 둔 상대 시간이다. 원본 파일 위치 = meta.{ref|perf}.range[0] + 상대 시간.
 * - 기준 음원 구간은 마디 경계(getSectionTimeRange)로 정한다.
 * - 내 합주 구간은 매칭된 박자(t_ref → t_perf)를 선형 보간해 구한다.
 *   매칭이 하나도 없으면 두 분석 구간의 길이 비율로 환산한다.
 */
import type { CompareRange } from "../components/AudioComparePlayer";
import type { AnalyzeResult, MatchedEvent, SectionMetrics } from "../types/analyze";
import { getSectionTimeRange } from "./analysis";

/** 매칭 박자로 기준 상대 시간 → 내 합주 상대 시간 환산 */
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
  // 범위 밖은 가장 가까운 매칭 박자의 시간 차를 그대로 적용
  if (tRef <= first.t_ref) return Math.max(0, tRef + (first.t_perf - first.t_ref));
  if (tRef >= last.t_ref) return Math.max(0, tRef + (last.t_perf - last.t_ref));

  // 이진 탐색으로 감싸는 두 점 찾기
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

/** 문제 구간 → 플레이어용 재생 구간 (원본 파일 기준 초). 계산할 수 없으면 null */
export function getSectionPlaybackRange(
  section: SectionMetrics,
  result: AnalyzeResult
): CompareRange | null {
  const r = getSectionTimeRange(section, result.bars, result);
  if (!r) return null;

  const refOrigin = result.meta.ref.range[0];
  const perfOrigin = result.meta.perf.range[0];
  const perfStart = mapRefToPerf(r[0], result.events, result);
  const perfEnd = Math.max(perfStart + 0.1, mapRefToPerf(r[1], result.events, result));

  return {
    ref: { startSec: refOrigin + r[0], endSec: refOrigin + r[1] },
    perf: { startSec: perfOrigin + perfStart, endSec: perfOrigin + perfEnd },
  };
}
