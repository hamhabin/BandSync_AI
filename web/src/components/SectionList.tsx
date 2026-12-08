import { useState } from "react";
import {
  describeSectionSummary,
  formatClock,
  formatCoverage,
  formatMs,
  formatPct,
  formatSec,
  getFlagLabel,
  getSectionTimeRange,
  getThresholds,
  sectionKey,
} from "../lib/analysis";
import type {
  AnalyzeResult,
  SectionFlag,
  SectionMetrics,
} from "../types/analyze";

interface SectionListProps {
  result: AnalyzeResult;
  selectedSection: SectionMetrics | null;
  onSelectSection: (section: SectionMetrics) => void;
}

function getFlagPillClass(flag: SectionFlag): string {
  switch (flag) {
    case "timing":
      return "pill pill-danger";
    case "tempo":
      return "pill pill-warn";
    case "low_coverage":
      return "pill pill-purple";
    case "no_onsets":
      return "pill pill-outline";
    case "arrangement_diff":
      return "pill pill-outline";
  }
}

export function SectionList({
  result,
  selectedSection,
  onSelectSection,
}: SectionListProps) {
  const [showAll, setShowAll] = useState(false);
  const thresholds = getThresholds(result);
  const { flagDeltaMs, flagTempoPct, minCoverage } = thresholds;
  const refOrigin = result.meta.ref.range[0];

  const flaggedSections = result.sections.filter((s) =>
    s.flags.some((f) => f !== "no_onsets" && f !== "arrangement_diff")
  );
  const visibleSections = showAll ? result.sections : flaggedSections;
  const activeKey = selectedSection ? sectionKey(selectedSection) : null;

  return (
    <section className="panel section-list-panel" aria-label="문제 구간 목록">
      <div className="panel-header-row">
        <div>
          <h2 className="panel-title">
            문제 구간 목록{" "}
            <span className="count-badge">{flaggedSections.length}</span>
          </h2>
          <p className="panel-subtitle">
            4마디 단위로 1마디씩 이동하며 점검합니다. 구간을 클릭하면 두 그래프가
            해당 마디로 동기 확대됩니다.
          </p>
        </div>

        <div className="section-toolbar">
          <div className="filter-toggle" role="group" aria-label="구간 필터">
            <button
              type="button"
              className={`filter-btn ${!showAll ? "active" : ""}`}
              onClick={() => setShowAll(false)}
            >
              문제 구간만 ({flaggedSections.length})
            </button>
            <button
              type="button"
              className={`filter-btn ${showAll ? "active" : ""}`}
              onClick={() => setShowAll(true)}
            >
              전체 구간 ({result.sections.length})
            </button>
          </div>
        </div>
      </div>

      {visibleSections.length === 0 ? (
        <div className="empty-state">
          {showAll
            ? "구간 분석 결과가 없습니다."
            : "기준을 벗어난 구간이 없습니다. '전체 구간'에서 곡 전체 흐름을 확인할 수 있습니다."}
        </div>
      ) : (
        <div className="section-cards-list" role="list">
          {visibleSections.map((sec) => {
            const key = sectionKey(sec);
            const isSelected = key === activeKey;
            const timeRange = getSectionTimeRange(sec, result.bars, result);
            const hasLowCov = sec.flags.includes("low_coverage");
            const hasNoOnsets = sec.flags.includes("no_onsets");
            const hasArrDiff = sec.flags.includes("arrangement_diff");
            const isMaeOver = sec.mae_ms !== null && sec.mae_ms > flagDeltaMs;
            const isTempoOver =
              sec.tempo_dev_pct !== null &&
              Math.abs(sec.tempo_dev_pct) > flagTempoPct;
            const isCovLow = !hasNoOnsets && !hasArrDiff && sec.coverage < minCoverage;

            return (
              <div key={key} role="listitem">
                <button
                  type="button"
                  aria-pressed={isSelected}
                  className={`section-row ${isSelected ? "selected" : ""} ${
                    hasLowCov ? "low-cov-row" : ""
                  }`}
                  onClick={() => onSelectSection(sec)}
                >
                  <div className="section-row-top">
                    <div className="section-bars">
                      <span className="bar-range-label">
                        {sec.bar_start}–{sec.bar_end}마디
                      </span>
                      {timeRange && (
                        <span className="time-range-label">
                          {formatSec(timeRange[0])} ~ {formatSec(timeRange[1])}
                          {refOrigin > 0
                            ? ` (원본 ${formatClock(refOrigin + timeRange[0])}~${formatClock(refOrigin + timeRange[1])})`
                            : ""}
                        </span>
                      )}
                      {isSelected && (
                        <span className="pill pill-info">동기 확대 중</span>
                      )}
                    </div>

                    <div className="section-flags">
                      {sec.flags.length > 0 ? (
                        sec.flags.map((flag) => (
                          <span key={flag} className={getFlagPillClass(flag)}>
                            {getFlagLabel(flag)}
                          </span>
                        ))
                      ) : (
                        <span className="pill pill-ok">기준 범위 내</span>
                      )}
                    </div>
                  </div>

                  <p
                    className={`section-plain-summary ${
                      hasLowCov ? "is-low-cov" : ""
                    }`}
                  >
                    {describeSectionSummary(sec, thresholds)}
                  </p>

                  <div className="section-metrics-row">
                    <div className={`sec-metric ${isMaeOver ? "val-danger" : ""}`}>
                      <span className="sec-metric-k">평균 오차 (MAE)</span>
                      <span className="sec-metric-v">
                        {formatMs(sec.mae_ms)}
                      </span>
                    </div>
                    <div className="sec-metric">
                      <span className="sec-metric-k">큰 오차 (RMSE)</span>
                      <span className="sec-metric-v">
                        {formatMs(sec.rmse_ms)}
                      </span>
                    </div>
                    <div className="sec-metric">
                      <span className="sec-metric-k">흔들림 (SD)</span>
                      <span className="sec-metric-v">{formatMs(sec.sd_ms)}</span>
                    </div>
                    <div className={`sec-metric ${isCovLow ? "val-purple" : ""}`}>
                      <span className="sec-metric-k">매칭률 (Cov)</span>
                      <span className="sec-metric-v">
                        {formatCoverage(sec.coverage)}
                      </span>
                    </div>
                    <div
                      className={`sec-metric ${isTempoOver ? "val-warn" : ""}`}
                    >
                      <span className="sec-metric-k">템포 차이</span>
                      <span className="sec-metric-v">
                        {formatPct(sec.tempo_dev_pct, true)}
                      </span>
                    </div>
                  </div>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
