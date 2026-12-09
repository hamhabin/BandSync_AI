import {
  formatBarRange,
  formatCoverage,
  formatMs,
  getThresholds,
  getWarningMessage,
  hasGlobalLowCoverage,
} from "../lib/analysis";
import { buildVerdict, STATUS_LABEL } from "../lib/verdict";
import type { AnalyzeResult } from "../types/analyze";
import { InfoTip } from "./InfoTip";

interface SummaryCardsProps {
  result: AnalyzeResult;
  /** Current group size (bars) used for the problem-section count (#8). */
  groupBars: number;
  onFocusSection?: () => void;
}

/**
 * Issue #10 ① 한 줄 결론: status badge (no score, SPEC §9) + one sentence +
 * next rehearsal action + three key numbers in band language.
 * Detailed metrics (RMSE, SD, counts) live in "자세히 보기".
 */
export function SummaryCards({ result, groupBars, onFocusSection }: SummaryCardsProps) {
  const { summary, warnings, meta } = result;
  const { flagDeltaMs, flagTempoPct, minCoverage } = getThresholds(result);
  const verdict = buildVerdict(result);
  const globalLowCoverage = hasGlobalLowCoverage(result);
  const extraWarnings = warnings.filter((w) => w !== "low_coverage");

  const tempoOff =
    summary.tempo_dev_pct !== null && Math.abs(summary.tempo_dev_pct) > flagTempoPct;
  const maeOff = summary.mae_ms !== null && summary.mae_ms > flagDeltaMs;

  return (
    <section className="summary-section" aria-label="분석 결론 요약">
      <div className={`verdict-card verdict-${verdict.status}`}>
        <div className="verdict-main">
          <div className="verdict-eyebrow">
            <span className="verdict-eyebrow-text">한 줄 결론</span>
            <span className={`status-badge status-${verdict.status}`}>
              {STATUS_LABEL[verdict.status]}
            </span>
          </div>
          <p className="verdict-headline">{verdict.headline}</p>
          {verdict.nextAction && (
            <div className="verdict-next">
              <span className="verdict-next-label">다음 합주에서</span>
              <span className="verdict-next-text">{verdict.nextAction}</span>
              {verdict.focusGuide && onFocusSection && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm verdict-next-btn"
                  onClick={onFocusSection}
                >
                  {formatBarRange(
                    verdict.focusGuide.section.bar_start,
                    verdict.focusGuide.section.bar_end
                  )}{" "}
                  보기
                </button>
              )}
            </div>
          )}
        </div>

        <div className="verdict-stats" role="list">
          <div className="verdict-stat" role="listitem">
            <span className="verdict-stat-label">
              속도
              <InfoTip
                label="속도 (전체 템포 차이)"
                description={`원곡 BPM과 합주 전체의 평균 속도를 비교합니다. ±${flagTempoPct}%를 넘으면 '템포 주의'로 봅니다.`}
              />
            </span>
            <span className={`verdict-stat-value ${tempoOff ? "is-warn" : ""}`}>
              {verdict.bpmText ?? "—"}
            </span>
            <span className="verdict-stat-sub">{verdict.tempoWord}</span>
          </div>

          <div className="verdict-stat" role="listitem">
            <span className="verdict-stat-label">
              박자 어긋남
              <InfoTip
                label="박자 어긋남 (평균 박자 오차, MAE)"
                description={`전체 속도 차이를 뺀 뒤 개별 박자가 평균적으로 얼마나 어긋났는지입니다. ${meta.bpm_ref.toFixed(0)} BPM에서 16분음표 한 칸과 비교해 보여 줍니다. ${flagDeltaMs}ms를 넘으면 '박자 주의'로 봅니다.`}
              />
            </span>
            <span className={`verdict-stat-value ${maeOff ? "is-danger" : ""}`}>
              평균 {formatMs(summary.mae_ms)}
            </span>
            <span className="verdict-stat-sub">{verdict.timingText ?? "계산 불가"}</span>
          </div>

          <div className="verdict-stat" role="listitem">
            <span className="verdict-stat-label">
              문제 구간
              <InfoTip
                label="문제 구간"
                description={`곡을 ${groupBars}마디씩 겹치지 않게 묶어, 속도·박자·매칭률 기준을 벗어난 묶음 수를 셉니다. 무음·편곡 차이로 평가에서 뺀 묶음은 세지 않습니다.`}
              />
            </span>
            <span
              className={`verdict-stat-value ${verdict.problemCount > 0 ? "is-warn" : ""}`}
            >
              {verdict.problemCount}곳
            </span>
            <span className="verdict-stat-sub">
              {groupBars}마디 묶음 {verdict.evaluatedCount}개 중 · 매칭률{" "}
              {formatCoverage(summary.coverage)}
            </span>
          </div>
        </div>
      </div>

      {globalLowCoverage && (
        <div className="alert alert-warning-strong" role="alert">
          <div className="alert-title-row">
            <span className="pill pill-danger">매칭률 낮음 — 참고 주의</span>
            <strong>박자 매칭률이 기준치 미만입니다</strong>
          </div>
          <p>
            현재 박자 매칭률(Coverage)이{" "}
            <strong>{formatCoverage(summary.coverage)}</strong>로 기준치(
            {(minCoverage * 100).toFixed(0)}%)보다 낮습니다. 비교에 성공한 박자(
            {summary.n_matched}/{summary.n_ref_onsets}개)가 부족해 수치의 참고
            신뢰도가 낮을 수 있습니다. 분석 구간을 맞추거나{" "}
            <strong>카운트인 자동 건너뛰기</strong> 옵션을 확인해 주세요.
          </p>
        </div>
      )}

      {extraWarnings.length > 0 && (
        <div className="alert alert-info" role="status">
          <strong>분석 안내:</strong>
          <ul className="warning-list">
            {extraWarnings.map((code) => (
              <li key={code}>{getWarningMessage(code)}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
