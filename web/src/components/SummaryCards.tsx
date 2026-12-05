import {
  formatCoverage,
  formatMs,
  formatPct,
  getPerfBpm,
  getSixteenthNoteMs,
  getThresholds,
  getWarningMessage,
  hasGlobalLowCoverage,
} from "../lib/analysis";
import type { AnalyzeResult } from "../types/analyze";
import { InfoTip } from "./InfoTip";
import { ReadingGuide } from "./ReadingGuide";

interface SummaryCardsProps {
  result: AnalyzeResult;
}

export function SummaryCards({ result }: SummaryCardsProps) {
  const { summary, warnings, sections, meta } = result;
  const { flagDeltaMs, flagTempoPct, minCoverage } = getThresholds(result);

  const globalLowCoverage = hasGlobalLowCoverage(result);
  const lowCoverageSectionCount = sections.filter((s) =>
    s.flags.includes("low_coverage")
  ).length;

  const isMaeHigh = summary.mae_ms !== null && summary.mae_ms > flagDeltaMs;
  const isTempoHigh =
    summary.tempo_dev_pct !== null &&
    Math.abs(summary.tempo_dev_pct) > flagTempoPct;

  const perfBpm = getPerfBpm(meta.bpm_ref, summary.tempo_dev_pct);
  const sixteenthMs = getSixteenthNoteMs(meta.bpm_ref);

  const tempoSubtext =
    summary.tempo_dev_pct === null || perfBpm === null
      ? "계산 불가"
      : Math.abs(summary.tempo_dev_pct) < 0.1
        ? `약 ${perfBpm.toFixed(1)} BPM (기준 ${meta.bpm_ref.toFixed(1)} BPM과 거의 같음)`
        : summary.tempo_dev_pct > 0
          ? `약 ${perfBpm.toFixed(1)} BPM · 기준(${meta.bpm_ref.toFixed(1)})보다 빠름`
          : `약 ${perfBpm.toFixed(1)} BPM · 기준(${meta.bpm_ref.toFixed(1)})보다 느림`;

  const extraWarnings = warnings.filter((w) => w !== "low_coverage");

  return (
    <section className="summary-section" aria-label="분석 요약 수치">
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
            {summary.n_matched}/{summary.n_ref_onsets}개)가 부족해 아래 오차
            수치의 참고 신뢰도가 낮을 수 있습니다. 분석 구간을 맞추거나{" "}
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

      <ReadingGuide
        bpmRef={meta.bpm_ref}
        flagDeltaMs={flagDeltaMs}
        flagTempoPct={flagTempoPct}
        minCoverage={minCoverage}
      />

      <div className="summary-grid">
        <article className={`metric-card ${isTempoHigh ? "metric-card-warn" : ""}`}>
          <div className="metric-header">
            <span className="metric-title-group">
              <span className="metric-label">전체 템포 차이</span>
              <span className="metric-abbr">Tempo Dev</span>
              <InfoTip
                label="전체 템포 차이 (Tempo Deviation)"
                description={`기준 음원(원곡)과 비교한 전체 평균 속도 차이입니다. (+)는 기준보다 빠름(달림), (−)는 느림(처짐)을 뜻합니다. ±${flagTempoPct}%를 넘으면 속도 이탈로 표시합니다.`}
              />
            </span>
            {isTempoHigh && (
              <span className="pill pill-warn">±{flagTempoPct}% 초과</span>
            )}
          </div>
          <div className="metric-value">
            {formatPct(summary.tempo_dev_pct, true)}
          </div>
          <div className="metric-sub">{tempoSubtext}</div>
        </article>

        <article className={`metric-card ${isMaeHigh ? "metric-card-alert" : ""}`}>
          <div className="metric-header">
            <span className="metric-title-group">
              <span className="metric-label">평균 박자 오차</span>
              <span className="metric-abbr">MAE</span>
              <InfoTip
                label="평균 박자 오차 (MAE)"
                description={`전체 템포 차이를 제외한 뒤 개별 박자가 평균적으로 얼마나 어긋났는지 나타냅니다. 10ms = 0.01초이며, ${meta.bpm_ref.toFixed(1)} BPM 기준 16분음표 1칸은 약 ${sixteenthMs.toFixed(0)}ms입니다.`}
              />
            </span>
            {isMaeHigh && (
              <span className="pill pill-danger">&gt; {flagDeltaMs}ms</span>
            )}
          </div>
          <div className="metric-value">{formatMs(summary.mae_ms)}</div>
          <div className="metric-sub">
            16분음표 1칸 ≈ {sixteenthMs.toFixed(0)}ms (10ms = 0.01초)
          </div>
        </article>

        <article className="metric-card">
          <div className="metric-header">
            <span className="metric-title-group">
              <span className="metric-label">큰 어긋남 비중</span>
              <span className="metric-abbr">RMSE</span>
              <InfoTip
                label="큰 어긋남 비중 (RMSE)"
                description="유독 크게 밀리거나 빨라진 박자에 더 큰 비중을 둔 평균 오차입니다. 평균 박자 오차(MAE)보다 확연히 크다면 특정 순간 크게 튄 박자가 있다는 뜻입니다."
              />
            </span>
          </div>
          <div className="metric-value">{formatMs(summary.rmse_ms)}</div>
          <div className="metric-sub">
            크게 튄 박자가 많을수록 MAE보다 커짐
          </div>
        </article>

        <article className="metric-card">
          <div className="metric-header">
            <span className="metric-title-group">
              <span className="metric-label">박자 흔들림 폭</span>
              <span className="metric-abbr">SD</span>
              <InfoTip
                label="박자 흔들림 폭 (SD, 표준편차)"
                description="박자가 어긋나는 정도가 일정하게 유지되는지, 들쭉날쭉 흔들리는지 보여주는 변동 폭입니다. 작을수록 리듬 간격이 고릅니다."
              />
            </span>
          </div>
          <div className="metric-value">{formatMs(summary.sd_ms)}</div>
          <div className="metric-sub">
            리듬이 일정한지 들쭉날쭉한지 나타내는 폭
          </div>
        </article>

        <article
          className={`metric-card ${
            globalLowCoverage
              ? "metric-card-danger-strong"
              : lowCoverageSectionCount > 0
                ? "metric-card-warn"
                : ""
          }`}
        >
          <div className="metric-header">
            <span className="metric-title-group">
              <span className="metric-label">박자 매칭률</span>
              <span className="metric-abbr">Coverage</span>
              <InfoTip
                label="박자 매칭률 (Alignment Coverage)"
                description={`기준 음원에서 감지된 박자(드럼 타격·기타 스트로크 등 음이 시작되는 지점, Onset) 중 합주 녹음과 짝을 맞춰 비교에 성공한 비율입니다. ${(minCoverage * 100).toFixed(0)}% 미만이면 참고 신뢰도가 낮아집니다.`}
              />
            </span>
            {globalLowCoverage ? (
              <span className="pill pill-danger">매칭률 낮음</span>
            ) : lowCoverageSectionCount > 0 ? (
              <span className="pill pill-warn">
                구간 주의 ({lowCoverageSectionCount})
              </span>
            ) : (
              <span className="pill pill-ok">매칭 안정</span>
            )}
          </div>
          <div className="metric-value">{formatCoverage(summary.coverage)}</div>
          <div className="metric-sub">
            비교된 박자(어택) {summary.n_matched} / {summary.n_ref_onsets}개
            (권장 {(minCoverage * 100).toFixed(0)}% 이상)
          </div>
        </article>
      </div>
    </section>
  );
}
