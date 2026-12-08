import { useMemo } from "react";
import { formatBarRange, sectionKey } from "../lib/analysis";
import { buildPracticeGuides } from "../lib/practice";
import type { AnalyzeResult, SectionMetrics } from "../types/analyze";

interface PracticeGuidePanelProps {
  result: AnalyzeResult;
  selectedSection: SectionMetrics | null;
  onSelectSection: (section: SectionMetrics) => void;
}

export function PracticeGuidePanel({
  result,
  selectedSection,
  onSelectSection,
}: PracticeGuidePanelProps) {
  const guides = useMemo(() => buildPracticeGuides(result), [result]);
  const activeKey = selectedSection ? sectionKey(selectedSection) : null;
  const hasOverallLowCov = result.warnings.includes("low_coverage");

  return (
    <section
      className="panel practice-guide-panel"
      aria-label="구간별 연습 방향 추천"
    >
      <div className="practice-header">
        <div>
          <h2 className="panel-title">
            구간별 연습 방향 추천{" "}
            <span className="count-badge">{guides.length}</span>
          </h2>
          <p className="feedback-subtitle">
            기준 음원 대비 전체 합주 믹스 참고 지표를 바탕으로 속도(템포)와
            박자 흔들림(타이밍) 문제를 나누어 합주 연습 순서를 제안합니다. 카드를
            누르면 해당 마디로 두 그래프가 확대됩니다.
          </p>
        </div>
      </div>

      {hasOverallLowCov && (
        <div className="feedback-warn" style={{ marginTop: "12px" }}>
          곡 전체 박자 매칭률이 낮아(신뢰도 낮음) 아래 연습 제안은 참고용으로만
          활용하고, 녹음 상태나 분석 구간 설정을 먼저 점검해 주세요.
        </div>
      )}

      {guides.length === 0 ? (
        <div className="take-empty-state">
          <p>
            기준 범위를 벗어난 문제 구간이 없습니다. 현재 속도(
            <strong>{result.meta.bpm_ref.toFixed(0)} BPM</strong> 기준)와 박자
            감각을 유지하며 전체 통주(풀 런스루) 연습을 이어가 보세요.
          </p>
        </div>
      ) : (
        <div className="practice-grid" role="list">
          {guides.map((guide) => {
            const key = sectionKey(guide.section);
            const isSelected = key === activeKey;

            return (
              <article
                key={key}
                role="listitem"
                className="practice-card"
                data-category={guide.category}
                data-selected={isSelected}
              >
                <div className="practice-card-top">
                  <div className="practice-card-badges">
                    <span className="practice-bar-badge">
                      {formatBarRange(guide.section.bar_start, guide.section.bar_end)}
                    </span>
                    <span
                      className={`practice-priority-pill ${
                        guide.lowConfidence
                          ? "is-low-cov"
                          : guide.category === "tempo_and_timing"
                            ? "is-high"
                            : "is-mid"
                      }`}
                    >
                      {guide.priorityLabel}
                    </span>
                    {guide.suggestedBpm !== null && (
                      <span className="practice-bpm-pill">
                        권장 클릭 {guide.suggestedBpm} BPM
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onSelectSection(guide.section)}
                  >
                    {isSelected ? "확대 중" : "그래프에서 보기"}
                  </button>
                </div>

                <h3 className="practice-card-title">{guide.title}</h3>
                <p className="practice-reason">{guide.reasonSummary}</p>

                <ul className="practice-steps">
                  {guide.drillSteps.map((step, idx) => (
                    <li key={idx}>{step}</li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      )}

      <div className="feedback-meta">
        <span>
          기준 음원 대비 참고 연습 제안 · 악기별 진단이 아닌 밴드 전체 믹스 기준
        </span>
      </div>
    </section>
  );
}
