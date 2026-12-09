import {
  formatBarRange,
  formatClock,
  getSectionTimeRange,
  sectionKey,
} from "../lib/analysis";
import { getSectionStatus, STATUS_LABEL, type StatusLevel } from "../lib/verdict";
import type { AnalyzeResult, SectionMetrics } from "../types/analyze";
import { GroupBarsField } from "./GroupBarsField";

interface SongMapProps {
  result: AnalyzeResult;
  selectedSection: SectionMetrics | null;
  onSelectSection: (section: SectionMetrics) => void;
  groupBars: number;
  storedGroupBars: number;
  onGroupBarsChange: (bars: number) => void;
}

const LEGEND: StatusLevel[] = ["stable", "tempo", "timing", "focus", "check", "excluded"];

/**
 * Issue #10 ② 곡 지도: one traffic-light cell per bar group (width ∝ bar count).
 * Clicking a cell zooms both charts to that group, like the problem-section cards.
 */
export function SongMap({
  result,
  selectedSection,
  onSelectSection,
  groupBars,
  storedGroupBars,
  onGroupBarsChange,
}: SongMapProps) {
  const refOrigin = result.meta.ref.range[0];
  const activeKey = selectedSection ? sectionKey(selectedSection) : null;
  const present = new Set(result.sections.map(getSectionStatus));
  const legend = LEGEND.filter((s) => s === "stable" || present.has(s));

  return (
    <section className="panel song-map-panel" aria-label="곡 지도">
      <div className="song-map-head">
        <div>
          <h2 className="panel-title">곡 지도</h2>
          <p className="panel-subtitle">
            곡 전체를 {groupBars}마디씩 나눠 상태를 색으로 보여 줍니다. 칸을 누르면
            아래 그래프가 그 구간으로 확대됩니다.
          </p>
        </div>
        <GroupBarsField
          groupBars={groupBars}
          storedGroupBars={storedGroupBars}
          totalBars={result.bars.length}
          onGroupBarsChange={onGroupBarsChange}
        />
      </div>

      {result.sections.length === 0 ? (
        <div className="empty-state">마디 정보가 없어 곡 지도를 그릴 수 없습니다.</div>
      ) : (
        <ol className="song-map-strip">
          {result.sections.map((sec) => {
            const key = sectionKey(sec);
            const status = getSectionStatus(sec);
            const range = getSectionTimeRange(sec, result.bars, result);
            const barCount = Math.max(1, sec.bar_end - sec.bar_start + 1);
            const label = formatBarRange(sec.bar_start, sec.bar_end);
            const clock = range
              ? `${formatClock(refOrigin + range[0])}~${formatClock(refOrigin + range[1])}`
              : "";
            return (
              <li key={key} className="song-map-item" style={{ flexGrow: barCount }}>
                <button
                  type="button"
                  className={`song-map-cell status-${status} ${
                    key === activeKey ? "is-selected" : ""
                  }`}
                  aria-pressed={key === activeKey}
                  aria-label={`${label} ${clock} · ${STATUS_LABEL[status]}`}
                  title={`${label} · ${clock} · ${STATUS_LABEL[status]}`}
                  onClick={() => onSelectSection(sec)}
                >
                  <span className="song-map-cell-bars">{sec.bar_start}</span>
                </button>
              </li>
            );
          })}
        </ol>
      )}

      <ul className="song-map-legend" aria-label="곡 지도 색 안내">
        {legend.map((s) => (
          <li key={s}>
            <span className={`song-map-swatch status-${s}`} aria-hidden="true" />
            {STATUS_LABEL[s]}
          </li>
        ))}
      </ul>
    </section>
  );
}
