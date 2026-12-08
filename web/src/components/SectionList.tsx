import { useEffect, useId, useState } from "react";
import {
  describeSectionSummary,
  formatBarRange,
  formatClock,
  formatCoverage,
  formatMs,
  formatPct,
  formatSec,
  getFlagLabel,
  getSectionTimeRange,
  getThresholds,
  hasProblemFlag,
  sectionKey,
} from "../lib/analysis";
import { validateGroupBarsInput } from "../lib/sectionGrouping";
import type {
  AnalyzeResult,
  SectionFlag,
  SectionMetrics,
} from "../types/analyze";

interface SectionListProps {
  result: AnalyzeResult;
  selectedSection: SectionMetrics | null;
  onSelectSection: (section: SectionMetrics) => void;
  /** Group size applied to this song (already capped at its bar count). */
  groupBars: number;
  /** Saved preference, which may exceed this song's bar count. */
  storedGroupBars: number;
  onGroupBarsChange: (bars: number) => void;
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
  groupBars,
  storedGroupBars,
  onGroupBarsChange,
}: SectionListProps) {
  const [showAll, setShowAll] = useState(false);
  const totalBars = result.bars.length;
  const [groupDraft, setGroupDraft] = useState(String(groupBars));
  const [groupError, setGroupError] = useState<string | null>(null);
  const groupInputId = useId();
  const groupHintId = useId();

  // Follow external changes (another song with fewer bars, stored value restored, ...)
  useEffect(() => {
    setGroupDraft(String(groupBars));
    setGroupError(null);
  }, [groupBars, totalBars]);

  const handleGroupDraftChange = (raw: string) => {
    setGroupDraft(raw);
    const check = validateGroupBarsInput(raw, totalBars);
    if (check.ok) {
      setGroupError(null);
      if (check.value !== storedGroupBars) onGroupBarsChange(check.value);
    } else {
      setGroupError(check.message);
    }
  };

  const handleGroupDraftBlur = () => {
    // leaving an invalid value: fall back to what is currently shown
    if (groupError) {
      setGroupDraft(String(groupBars));
      setGroupError(null);
    }
  };

  const lastGroupShort = totalBars > 0 && totalBars % groupBars !== 0;
  const isCapped = totalBars > 0 && storedGroupBars > totalBars;
  const thresholds = getThresholds(result);
  const { flagDeltaMs, flagTempoPct, minCoverage } = thresholds;
  const refOrigin = result.meta.ref.range[0];

  const flaggedSections = result.sections.filter(hasProblemFlag);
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
            {totalBars > 0
              ? `${groupBars}마디씩 겹치지 않게 묶어 점검합니다${
                  lastGroupShort ? " (마지막 묶음은 남은 마디만)" : ""
                }. `
              : ""}
            구간을 클릭하면 두 그래프가 해당 마디로 동기 확대됩니다.
          </p>
        </div>

        <div className="section-toolbar">
          {totalBars > 0 && (
            <div className="group-bars-field">
              <label className="group-bars-label" htmlFor={groupInputId}>
                묶음 단위
              </label>
              <input
                id={groupInputId}
                className={`group-bars-input ${groupError ? "is-invalid" : ""}`}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={groupDraft}
                aria-invalid={groupError !== null}
                aria-describedby={groupHintId}
                onChange={(e) => handleGroupDraftChange(e.target.value)}
                onBlur={handleGroupDraftBlur}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
              <span className="group-bars-unit">마디</span>
              <span
                id={groupHintId}
                className={`group-bars-hint ${groupError ? "is-error" : ""}`}
                role={groupError ? "alert" : undefined}
              >
                {groupError ??
                  (isCapped
                    ? `저장된 ${storedGroupBars}마디가 이 곡 전체(${totalBars}마디)보다 커서 ${totalBars}마디로 보여 줍니다.`
                    : `1~${totalBars} 사이 정수 · 다음 분석에도 유지됩니다.`)}
              </span>
            </div>
          )}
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
                        {formatBarRange(sec.bar_start, sec.bar_end)}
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
