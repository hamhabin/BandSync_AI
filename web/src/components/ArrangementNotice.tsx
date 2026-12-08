import { Info } from "lucide-react";
import { formatClock } from "../lib/analysis";
import type {
  AnalyzeResult,
  ArrangementDiff,
  ArrangementDiffKind,
} from "../types/analyze";

interface ArrangementNoticeProps {
  result: AnalyzeResult;
}

const KIND_LABEL: Record<ArrangementDiffKind, string> = {
  ref_only: "원곡에만 있음",
  perf_only: "합주에만 있음",
  mismatch: "서로 다르게 연주됨",
};

/**
 * Clock range "m:ss ~ m:ss" in the original file, "m:ss 부근" when both ends
 * round to the same second, or null for an empty span.
 */
function clockRange(start: number, end: number, origin: number): string | null {
  if (!(end - start > 0.05)) return null;
  const from = formatClock(origin + start);
  const to = formatClock(origin + end);
  return from === to ? `${from} 부근` : `${from} ~ ${to}`;
}

function describeWhere(
  diff: ArrangementDiff,
  refOrigin: number,
  perfOrigin: number
): string {
  const parts: string[] = [];
  if (diff.bar_start !== null && diff.bar_end !== null) {
    parts.push(
      diff.bar_start === diff.bar_end
        ? `${diff.bar_start}마디 부근`
        : `${diff.bar_start}–${diff.bar_end}마디`
    );
  }
  const ref = clockRange(diff.ref_start, diff.ref_end, refOrigin);
  if (ref) parts.push(`원곡 ${ref}`);
  const perf = clockRange(diff.perf_start, diff.perf_end, perfOrigin);
  if (perf) parts.push(`합주 ${perf}`);
  return parts.join(" · ");
}

/**
 * Issue #2/#3 follow-up: list arrangement differences that were excluded from
 * the metrics, and warn when the reference track fades out.
 * Renders nothing when there is nothing to report.
 */
export function ArrangementNotice({ result }: ArrangementNoticeProps) {
  const diffs = result.arrangement_diffs ?? [];
  const fadeoutSec = result.meta.fadeout_ref_sec ?? null;
  if (diffs.length === 0 && fadeoutSec === null) return null;

  const refOrigin = result.meta.ref.range[0];
  const perfOrigin = result.meta.perf.range[0];

  return (
    <section
      className="panel analysis-notice"
      aria-label="편곡 차이 및 페이드아웃 안내"
    >
      <div className="analysis-notice-head">
        <Info size={16} strokeWidth={1.8} aria-hidden="true" />
        <strong>비교에서 제외하거나 참고할 구간</strong>
      </div>

      {diffs.length > 0 && (
        <div className="analysis-notice-block">
          <p className="analysis-notice-lead">
            원곡과 합주의 편곡이 다른 곳 <strong>{diffs.length}곳</strong>을
            찾아 템포·박자 평균 계산에서 뺐습니다.
          </p>
          <ul className="analysis-notice-list">
            {diffs.map((diff, idx) => (
              <li key={`${diff.kind}-${diff.ref_start}-${diff.perf_start}-${idx}`}>
                <span className="pill pill-outline">{KIND_LABEL[diff.kind]}</span>
                <span className="analysis-notice-where">
                  {describeWhere(diff, refOrigin, perfOrigin)}
                </span>
                {diff.detail && (
                  <span className="analysis-notice-detail">{diff.detail}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {fadeoutSec !== null && (
        <p className="analysis-notice-lead">
          원곡 <strong>{formatClock(fadeoutSec)}</strong>부터 소리가 점점
          작아지는 <strong>페이드아웃</strong>이 감지되었습니다. 이 뒤로는
          박자가 작게 들려 수치가 부정확할 수 있으니 참고만 해 주세요.
        </p>
      )}
    </section>
  );
}
