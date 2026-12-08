import { useMemo } from "react";
import { Activity } from "lucide-react";
import {
  findBarAtTime,
  formatClock,
  formatMs,
  formatPct,
  formatSec,
  getDeltaDirectionWord,
  getPerfBpm,
  getTempoDirectionWord,
  getThresholds,
} from "../lib/analysis";
import { findNearestIndex } from "../lib/chartTheme";
import type { AnalyzeResult } from "../types/analyze";

interface TimelineInspectorProps {
  result: AnalyzeResult;
  scrubX: number | null;
}

/** Max distance (sec) to associate a timing hit with the cursor position. */
const EVENT_PROXIMITY_SEC = 0.65;
/** Max distance (sec) to associate a 4-bar tempo window center with the cursor. */
const TEMPO_PROXIMITY_SEC = 6.0;

export function TimelineInspector({ result, scrubX }: TimelineInspectorProps) {
  const { flagDeltaMs, flagTempoPct } = getThresholds(result);
  const refOrigin = result.meta.ref.range[0];
  const bpmRef = result.meta.bpm_ref;

  const snapshot = useMemo(() => {
    if (scrubX === null) return null;

    const bar = findBarAtTime(result.bars, scrubX);

    // Prefer a 4-bar tempo window that contains the current bar; otherwise nearest center within threshold
    let tempoPoint = null as AnalyzeResult["tempo"][number] | null;
    if (result.tempo.length > 0) {
      if (bar) {
        const covering = result.tempo.filter(
          (tp) => bar.bar >= tp.bar_start && bar.bar <= tp.bar_end
        );
        if (covering.length > 0) {
          const bestIdx = findNearestIndex(
            covering,
            scrubX,
            (tp) => tp.ref_center_sec
          );
          tempoPoint = bestIdx >= 0 ? covering[bestIdx]! : null;
        }
      }
      if (!tempoPoint) {
        const idx = findNearestIndex(
          result.tempo,
          scrubX,
          (tp) => tp.ref_center_sec
        );
        if (idx >= 0) {
          const candidate = result.tempo[idx]!;
          if (Math.abs(candidate.ref_center_sec - scrubX) <= TEMPO_PROXIMITY_SEC) {
            tempoPoint = candidate;
          }
        }
      }
    }

    // Only show timing hit delta if an actual matched event is near the cursor
    let nearbyEvent = null as AnalyzeResult["events"][number] | null;
    if (result.events.length > 0) {
      const idx = findNearestIndex(result.events, scrubX, (ev) => ev.t_ref);
      if (idx >= 0) {
        const candidate = result.events[idx]!;
        if (Math.abs(candidate.t_ref - scrubX) <= EVENT_PROXIMITY_SEC) {
          nearbyEvent = candidate;
        }
      }
    }

    return { bar, tempoPoint, nearbyEvent };
  }, [scrubX, result]);

  const timeLabel =
    scrubX !== null
      ? refOrigin > 0
        ? `${formatSec(scrubX)} (원본 ${formatClock(refOrigin + scrubX, true)})`
        : formatSec(scrubX)
      : "";

  return (
    <div
      className={`timeline-inspector ${snapshot ? "is-active" : ""}`}
      role="status"
      aria-live="polite"
    >
      {!snapshot ? (
        <div className="inspector-idle">
          <Activity
            size={15}
            strokeWidth={1.8}
            absoluteStrokeWidth
            aria-hidden="true"
          />
          <span>
            그래프 위를 가리키거나 좌우로 드래그하면{" "}
            <strong>현재 마디의 템포(4마디 창)</strong>와{" "}
            <strong>인근 개별 박자 편차(δ)</strong>를 함께 읽을 수 있습니다.
          </span>
        </div>
      ) : (
        <div className="inspector-grid">
          <div className="inspector-cell inspector-cell--pos">
            <span className="inspector-k">현재 위치</span>
            <span className="inspector-v">
              {snapshot.bar ? (
                <>
                  <strong>{snapshot.bar.bar}마디</strong>
                  <span className="inspector-sub">{timeLabel}</span>
                </>
              ) : (
                <strong>{timeLabel}</strong>
              )}
            </span>
          </div>

          <div className="inspector-divider" aria-hidden="true" />

          <div className="inspector-cell">
            <span className="inspector-k">
              {snapshot.tempoPoint
                ? `템포 (${snapshot.tempoPoint.bar_start}–${snapshot.tempoPoint.bar_end}마디 창)`
                : "템포 (4마디 창)"}
            </span>
            <span className="inspector-v">
              {snapshot.tempoPoint &&
              snapshot.tempoPoint.tempo_dev_pct !== null ? (
                <>
                  <strong
                    className={
                      Math.abs(snapshot.tempoPoint.tempo_dev_pct) > flagTempoPct
                        ? "is-warn"
                        : ""
                    }
                  >
                    {formatPct(snapshot.tempoPoint.tempo_dev_pct, true)}
                  </strong>
                  <span className="inspector-sub">
                    {(() => {
                      const bpm = getPerfBpm(
                        bpmRef,
                        snapshot.tempoPoint.tempo_dev_pct
                      );
                      const dir = getTempoDirectionWord(
                        snapshot.tempoPoint.tempo_dev_pct
                      );
                      return bpm !== null
                        ? `약 ${bpm.toFixed(1)} BPM · ${dir}`
                        : dir;
                    })()}
                  </span>
                </>
              ) : (
                <span className="inspector-empty">해당 구간 데이터 없음</span>
              )}
            </span>
          </div>

          <div className="inspector-divider" aria-hidden="true" />

          <div className="inspector-cell">
            <span className="inspector-k">인근 박자 편차 δ</span>
            <span className="inspector-v">
              {snapshot.nearbyEvent ? (
                <>
                  <strong
                    className={
                      Math.abs(snapshot.nearbyEvent.delta_ms) > flagDeltaMs
                        ? "is-danger"
                        : ""
                    }
                  >
                    {formatMs(snapshot.nearbyEvent.delta_ms, true)}
                  </strong>
                  <span className="inspector-sub">
                    {getDeltaDirectionWord(snapshot.nearbyEvent.delta_ms)}
                  </span>
                </>
              ) : (
                <span className="inspector-empty">인근 비교 박자 없음</span>
              )}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
