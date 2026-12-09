import { useMemo, useState } from "react";
import {
  describeSectionSummary,
  formatBarRange,
  formatClock,
  getSectionTimeRange,
  getThresholds,
  hasProblemFlag,
  sectionKey,
} from "../lib/analysis";
import { buildPracticeGuides, type SectionPracticeGuide } from "../lib/practice";
import { getSectionStatus, STATUS_LABEL } from "../lib/verdict";
import type { AnalyzeResult, SectionMetrics } from "../types/analyze";

interface SectionListProps {
  result: AnalyzeResult;
  selectedSection: SectionMetrics | null;
  onSelectSection: (section: SectionMetrics) => void;
  /** Group size applied to this song (#8). */
  groupBars: number;
}

/**
 * Issue #10 ③ 문제 구간 카드: the old problem list and the practice guide merged into
 * one card per group. "문제 구간만" is sorted by severity; "전체 구간" keeps bar order
 * and folds stable groups into one-line rows. Per-group numbers live in 자세히 보기.
 */
export function SectionList({
  result,
  selectedSection,
  onSelectSection,
  groupBars,
}: SectionListProps) {
  const [showAll, setShowAll] = useState(false);
  const thresholds = getThresholds(result);
  const refOrigin = result.meta.ref.range[0];
  const totalBars = result.bars.length;
  const lastGroupShort = totalBars > 0 && totalBars % groupBars !== 0;

  const guides = useMemo(() => buildPracticeGuides(result), [result]);
  const guideByKey = useMemo(
    () => new Map(guides.map((g) => [sectionKey(g.section), g])),
    [guides]
  );
  const flaggedSections = result.sections.filter(hasProblemFlag);
  // Problem view: most severe first (same order as the practice guide)
  const visibleSections = showAll ? result.sections : guides.map((g) => g.section);
  const activeKey = selectedSection ? sectionKey(selectedSection) : null;
  const hasOverallLowCov = result.warnings.includes("low_coverage");

  const clockRange = (sec: SectionMetrics) => {
    const r = getSectionTimeRange(sec, result.bars, result);
    return r ? `${formatClock(refOrigin + r[0])} ~ ${formatClock(refOrigin + r[1])}` : null;
  };

  const renderPractice = (guide: SectionPracticeGuide) => (
    <div className={`section-practice ${guide.lowConfidence ? "is-low-conf" : ""}`}>
      <div className="section-practice-head">
        <span className="section-practice-label">연습 방법</span>
        <strong className="section-practice-title">{guide.title}</strong>
        {guide.suggestedBpm !== null && (
          <span className="pill pill-outline">{guide.suggestedBpm} BPM</span>
        )}
      </div>
      <ol className="section-practice-steps">
        {guide.drillSteps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </div>
  );

  return (
    <section className="panel section-list-panel" aria-label="문제 구간">
      <div className="panel-header-row">
        <div>
          <h2 className="panel-title">
            문제 구간 <span className="count-badge">{flaggedSections.length}</span>
          </h2>
          <p className="panel-subtitle">
            {totalBars > 0
              ? `${groupBars}마디씩 묶어 ${showAll ? "마디 순서대로" : "심한 순서대로"} 보여 줍니다${
                  lastGroupShort ? " (마지막 묶음은 남은 마디만)" : ""
                }. `
              : ""}
            카드를 누르면 두 그래프가 그 구간으로 확대됩니다.
          </p>
        </div>

        <div className="section-toolbar">
          <div className="filter-toggle" role="group" aria-label="구간 필터">
            <button
              type="button"
              className={`filter-btn ${!showAll ? "active" : ""}`}
              aria-pressed={!showAll}
              onClick={() => setShowAll(false)}
            >
              문제 구간만 ({flaggedSections.length})
            </button>
            <button
              type="button"
              className={`filter-btn ${showAll ? "active" : ""}`}
              aria-pressed={showAll}
              onClick={() => setShowAll(true)}
            >
              전체 구간 ({result.sections.length})
            </button>
          </div>
        </div>
      </div>

      {hasOverallLowCov && !showAll && guides.length > 0 && (
        <div className="practice-global-warn" role="note">
          전체 박자 매칭률이 낮아 연습 방법은 참고용입니다. 원본 녹음 상태를 먼저
          확인해 주세요.
        </div>
      )}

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
            const status = getSectionStatus(sec);
            const guide = guideByKey.get(key);
            const clock = clockRange(sec);
            const compact = showAll && !guide;

            return (
              <div
                key={key}
                role="listitem"
                className={`section-card status-row-${status} ${
                  isSelected ? "selected" : ""
                } ${compact ? "section-card-compact" : ""}`}
              >
                <button
                  type="button"
                  aria-pressed={isSelected}
                  className="section-row"
                  onClick={() => onSelectSection(sec)}
                >
                  <span className="section-row-top">
                    <span className="section-bars">
                      <span className="bar-range-label">
                        {formatBarRange(sec.bar_start, sec.bar_end)}
                      </span>
                      {clock && <span className="time-range-label">{clock}</span>}
                      {isSelected && <span className="pill pill-info">확대 중</span>}
                    </span>
                    <span className={`status-badge status-${status}`}>
                      {STATUS_LABEL[status]}
                    </span>
                  </span>

                  {(!compact || status === "excluded") && (
                    <span
                      className={compact ? "section-compact-note" : "section-plain-summary"}
                    >
                      {describeSectionSummary(sec, thresholds)}
                    </span>
                  )}
                </button>
                {guide && renderPractice(guide)}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
