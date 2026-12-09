import { useMemo, useState } from "react";
import type { Annotations, Data, Layout, Shape } from "plotly.js";
import {
  describeSixteenthRatio,
  findBarAtTime,
  formatClock,
  formatMs,
  formatSec,
  getDeltaDirectionWord,
  getSectionTimeRange,
  getThresholds,
  getTimelineBounds,
  isInformationalFlag,
  mergeIntervals,
  sectionKey,
} from "../lib/analysis";
import type { XAxisUnit } from "../lib/axisUnit";
import {
  buildChartXAxis,
  formatBarClockLabel,
  getChartPalette,
  getTooltipCardStyle,
} from "../lib/chartTheme";
import { useTheme } from "../lib/theme";
import type { AnalyzeResult, SectionMetrics } from "../types/analyze";
import { PlotlyChart, type PlotlyHoverInfo } from "./PlotlyChart";

interface TimingChartProps {
  result: AnalyzeResult;
  xRange: [number, number] | null;
  selectedSection: SectionMetrics | null;
  onXRangeChange: (range: [number, number] | null) => void;
  scrubX?: number | null;
  onScrubXChange?: (x: number | null) => void;
  /** Issue #7: x-axis display unit shared by both charts (default "bar"). */
  xUnit?: XAxisUnit;
}

export function TimingChart({
  result,
  xRange,
  selectedSection,
  onXRangeChange,
  scrubX = null,
  onScrubXChange,
  xUnit = "bar",
}: TimingChartProps) {
  const { theme } = useTheme();
  const palette = useMemo(() => getChartPalette(theme), [theme]);
  const [hoverInfo, setHoverInfo] = useState<PlotlyHoverInfo | null>(null);
  const { flagDeltaMs, matchWindowMs } = getThresholds(result);
  const fullBounds = useMemo(() => getTimelineBounds(result), [result]);
  const refOrigin = result.meta.ref.range[0];
  const perfOrigin = result.meta.perf.range[0];

  const hasExcludedSections = useMemo(
    () => result.sections.some((sec) => sec.flags.some(isInformationalFlag)),
    [result.sections]
  );

  const maxAbsDelta = useMemo(() => {
    let maxVal = flagDeltaMs * 1.45;
    for (const e of result.events) {
      if (Number.isFinite(e.delta_ms)) {
        const candidate = Math.abs(e.delta_ms) * 1.25;
        if (candidate > maxVal) maxVal = candidate;
      }
    }
    return maxVal;
  }, [result.events, flagDeltaMs]);

  const data = useMemo<Data[]>(() => {
    const traces: Data[] = [
      {
        type: "scatter",
        mode: "markers",
        name: "비교된 박자 어긋남 (δ)",
        x: result.events.map((e) => e.t_ref),
        y: result.events.map((e) => e.delta_ms),
        marker: {
          size: 8.5,
          color: result.events.map((e) =>
            Math.abs(e.delta_ms) > flagDeltaMs ? palette.red : palette.ink
          ),
          line: { color: palette.markerRing, width: 1.2 },
        },
        customdata: result.events.map((e) => {
          const refTime =
            refOrigin > 0
              ? `${formatSec(e.t_ref)} (원본 ${formatClock(refOrigin + e.t_ref, true)})`
              : formatSec(e.t_ref);
          const perfTime =
            perfOrigin > 0
              ? `${formatSec(e.t_perf)} (녹음 ${formatClock(perfOrigin + e.t_perf, true)})`
              : formatSec(e.t_perf);
          return [
            e.bar,
            refTime,
            getDeltaDirectionWord(e.delta_ms),
            perfTime,
            e.dt_ms.toFixed(1),
            e.trend_ms.toFixed(1),
          ];
        }),
        hovertemplate:
          "<b>%{customdata[0]}마디</b> (기준 %{customdata[1]})<br>" +
          "박자 어긋남 δ: <b>%{y:+.1f} ms</b> (%{customdata[2]})<br>" +
          "합주 시각: %{customdata[3]}<br>" +
          "전체 밀림 dt: %{customdata[4]} ms / 구간 흐름 trend: %{customdata[5]} ms" +
          "<extra></extra>",
      },
    ];

    if (result.unmatched_ref.length > 0) {
      // Place unmatched markers on a dedicated bottom rail so they never overlap y=0 (on-beat) points
      const railY = -maxAbsDelta * 0.9;
      traces.push({
        type: "scatter",
        mode: "markers",
        name: `비교 제외된 박자 (${result.unmatched_ref.length})`,
        x: result.unmatched_ref,
        y: result.unmatched_ref.map(() => railY),
        marker: {
          symbol: "x",
          size: 7.5,
          color: palette.unmatched,
          opacity: 0.85,
        },
        customdata: result.unmatched_ref.map((t) =>
          refOrigin > 0
            ? `${formatSec(t)} (원본 ${formatClock(refOrigin + t, true)})`
            : formatSec(t)
        ),
        hovertemplate:
          "<b>비교 제외된 박자 (미매칭)</b><br>" +
          "기준 시각: %{customdata}<br>" +
          `소리 겹침·무음 또는 ±${matchWindowMs}ms 초과로 비교 제외` +
          "<extra></extra>",
      });
    }

    return traces;
  }, [
    result.events,
    result.unmatched_ref,
    flagDeltaMs,
    matchWindowMs,
    maxAbsDelta,
    refOrigin,
    perfOrigin,
    palette,
  ]);

  const layout = useMemo<Partial<Layout>>(() => {
    const shapes: Partial<Shape>[] = [];
    const annotations: Partial<Annotations>[] = [];
    const selectedKey = selectedSection ? sectionKey(selectedSection) : null;

    // Group & merge overlapping intervals per flag priority so alpha doesn't stack 4x
    const timingRanges: [number, number][] = [];
    const lowCovRanges: [number, number][] = [];
    const tempoOnlyRanges: [number, number][] = [];
    // no_onsets / arrangement_diff: not evaluated → neutral grey, never tempo color (#2, #3)
    const excludedRanges: [number, number][] = [];

    for (const sec of result.sections) {
      if (selectedKey === sectionKey(sec)) continue;
      if (sec.flags.length === 0) continue;
      const secRange = getSectionTimeRange(sec, result.bars, result);
      if (!secRange) continue;

      if (sec.flags.includes("timing")) {
        timingRanges.push(secRange);
      } else if (sec.flags.includes("low_coverage")) {
        lowCovRanges.push(secRange);
      } else if (sec.flags.includes("tempo")) {
        tempoOnlyRanges.push(secRange);
      } else if (sec.flags.some(isInformationalFlag)) {
        excludedRanges.push(secRange);
      }
    }

    for (const interval of mergeIntervals(excludedRanges)) {
      shapes.push({
        type: "rect",
        xref: "x",
        yref: "paper",
        x0: interval.start,
        x1: interval.end,
        y0: 0,
        y1: 1,
        layer: "below",
        fillcolor: palette.excludedFill,
        line: { width: 0 },
      });
    }

    for (const interval of mergeIntervals(tempoOnlyRanges)) {
      shapes.push({
        type: "rect",
        xref: "x",
        yref: "paper",
        x0: interval.start,
        x1: interval.end,
        y0: 0,
        y1: 1,
        layer: "below",
        fillcolor: palette.amberFillTiming,
        line: { width: 0 },
      });
    }
    for (const interval of mergeIntervals(lowCovRanges)) {
      shapes.push({
        type: "rect",
        xref: "x",
        yref: "paper",
        x0: interval.start,
        x1: interval.end,
        y0: 0,
        y1: 1,
        layer: "below",
        fillcolor: palette.lowCovFill,
        line: { width: 0 },
      });
    }
    for (const interval of mergeIntervals(timingRanges)) {
      shapes.push({
        type: "rect",
        xref: "x",
        yref: "paper",
        x0: interval.start,
        x1: interval.end,
        y0: 0,
        y1: 1,
        layer: "below",
        fillcolor: palette.redFill,
        line: { width: 0 },
      });
    }

    // Selected section highlight always drawn last (on top)
    if (selectedSection) {
      const selRange = getSectionTimeRange(selectedSection, result.bars, result);
      if (selRange) {
        shapes.push({
          type: "rect",
          xref: "x",
          yref: "paper",
          x0: selRange[0],
          x1: selRange[1],
          y0: 0,
          y1: 1,
          layer: "below",
          fillcolor: palette.selectedFill,
          line: { color: palette.selectedLine, width: 1.5 },
        });
      }
    }

    // Subtle horizontal reference range band (-flag_delta_ms ~ +flag_delta_ms)
    shapes.push({
      type: "rect",
      xref: "paper",
      yref: "y",
      x0: 0,
      x1: 1,
      y0: -flagDeltaMs,
      y1: flagDeltaMs,
      layer: "below",
      fillcolor: palette.safeBandFill,
      line: { width: 0 },
    });

    // Bar guide lines + x-axis ticks in the chosen unit (Issue #7: 마디 | 시간)
    const viewRange = xRange ?? fullBounds;
    const xAxis = buildChartXAxis({
      bars: result.bars,
      viewRange,
      fullBounds,
      refOrigin,
      unit: xUnit,
      palette,
    });
    for (const lb of xAxis.lineBars) {
      shapes.push({
        type: "line",
        xref: "x",
        yref: "paper",
        x0: lb.x,
        x1: lb.x,
        y0: 0,
        y1: 1,
        layer: "below",
        line: {
          color: lb.isPhrase ? palette.barPhraseLine : palette.barLine,
          width: lb.isPhrase ? 1.2 : 0.9,
          dash: lb.isPhrase ? "solid" : "dot",
        },
      });
    }

    // 0ms neutral line
    shapes.push({
      type: "line",
      xref: "paper",
      yref: "y",
      x0: 0,
      x1: 1,
      y0: 0,
      y1: 0,
      line: { color: palette.zeroLine, width: 1.2 },
    });

    // +flag_delta_ms and -flag_delta_ms dashed reference lines
    shapes.push(
      {
        type: "line",
        xref: "paper",
        yref: "y",
        x0: 0,
        x1: 1,
        y0: flagDeltaMs,
        y1: flagDeltaMs,
        line: { color: palette.red, width: 1.25, dash: "dash" },
      },
      {
        type: "line",
        xref: "paper",
        yref: "y",
        x0: 0,
        x1: 1,
        y0: -flagDeltaMs,
        y1: -flagDeltaMs,
        line: { color: palette.red, width: 1.25, dash: "dash" },
      }
    );

    // Threshold + direction annotations (U1)
    annotations.push(
      {
        xref: "paper",
        yref: "y",
        x: 0.995,
        y: flagDeltaMs,
        text: `+${flagDeltaMs}ms 기준`,
        showarrow: false,
        xanchor: "right",
        yanchor: "bottom",
        font: { size: 11, color: palette.redText },
      },
      {
        xref: "paper",
        yref: "y",
        x: 0.995,
        y: 0,
        text: "0ms 정박",
        showarrow: false,
        xanchor: "right",
        yanchor: "bottom",
        font: { size: 10.5, color: palette.barLabelStrong },
      },
      {
        xref: "paper",
        yref: "y",
        x: 0.995,
        y: -flagDeltaMs,
        text: `-${flagDeltaMs}ms 기준`,
        showarrow: false,
        xanchor: "right",
        yanchor: "top",
        font: { size: 11, color: palette.redText },
      },
      {
        xref: "paper",
        yref: "paper",
        x: 0.01,
        y: 0.98,
        text: "▲ 박자 밀림 (늦음)",
        showarrow: false,
        xanchor: "left",
        yanchor: "top",
        font: { size: 11.5, color: palette.redText },
        bgcolor: palette.annoBgMuted,
      },
      {
        xref: "paper",
        yref: "paper",
        x: 0.01,
        y: 0.12,
        text: "▼ 박자 앞섬 (빠름)",
        showarrow: false,
        xanchor: "left",
        yanchor: "bottom",
        font: { size: 11.5, color: palette.text },
        bgcolor: palette.annoBg,
      }
    );

    return {
      height: 334,
      margin: { t: 48, r: 22, b: xAxis.marginBottom, l: 64 },
      paper_bgcolor: "transparent",
      plot_bgcolor: palette.plotBg,
      font: {
        family: "'BusanDandiGothic', -apple-system, sans-serif",
        size: 13,
        color: palette.text,
      },
      hoverlabel: {
        bgcolor: palette.hoverBg,
        bordercolor: palette.hoverBorder,
        font: { color: palette.hoverText, family: "'BusanDandiGothic', sans-serif" },
      },
      legend: {
        orientation: "h",
        x: 0,
        y: 1.18,
        font: { size: 12, color: palette.text },
      },
      hovermode: "closest",
      xaxis: {
        ...xAxis.axis,
        zeroline: false,
      },
      yaxis: {
        title: { text: "박자 어긋남 δ (ms)" },
        gridcolor: palette.grid,
        zeroline: false,
        range: [-maxAbsDelta, maxAbsDelta],
      },
      shapes,
      annotations,
    };
  }, [result, selectedSection, flagDeltaMs, maxAbsDelta, xRange, fullBounds, refOrigin, palette, xUnit]);

  const tooltipOverlay = (() => {
    if (!hoverInfo) return null;

    if (hoverInfo.traceIndex === 1) {
      const tUnmatched = result.unmatched_ref[hoverInfo.pointIndex];
      if (tUnmatched === undefined) return null;
      return (
        <div
          className="chart-tooltip-card"
          style={getTooltipCardStyle(hoverInfo)}
          role="status"
        >
          <div className="chart-tooltip-head">
            <span className="chart-tooltip-title">
              미매칭 박자 ·{" "}
              {formatBarClockLabel(
                findBarAtTime(result.bars, tUnmatched)?.bar ?? null,
                tUnmatched,
                refOrigin,
                true
              )}
            </span>
            <span className="pill pill-outline">비교 제외</span>
          </div>
          <div className="chart-tooltip-meta">
            <span>
              기준 시각 {formatSec(tUnmatched)}
              {refOrigin > 0
                ? ` (${formatClock(refOrigin + tUnmatched, true)})`
                : ""}
            </span>
            <span>소리 겹침·무음 또는 ±{matchWindowMs}ms 초과로 제외됨</span>
          </div>
        </div>
      );
    }

    const ev = result.events[hoverInfo.pointIndex];
    if (!ev) return null;
    const isFlagged = Math.abs(ev.delta_ms) > flagDeltaMs;

    return (
      <div
        className="chart-tooltip-card"
        style={getTooltipCardStyle(hoverInfo)}
        role="status"
      >
        <div className="chart-tooltip-head">
          <span className="chart-tooltip-title">
            {formatBarClockLabel(ev.bar, ev.t_ref, refOrigin, true)}
          </span>
          <span className={`pill ${isFlagged ? "pill-danger" : "pill-ok"}`}>
            {isFlagged ? `±${flagDeltaMs}ms 초과` : "기준 범위 내"}
          </span>
        </div>
        <div className={`chart-tooltip-value ${isFlagged ? "is-danger" : ""}`}>
          {formatMs(ev.delta_ms, true)}
          <span className="chart-tooltip-dir">
            {getDeltaDirectionWord(ev.delta_ms)}
          </span>
        </div>
        <div className="chart-tooltip-meta">
          <span>
            {describeSixteenthRatio(ev.delta_ms, result.meta.bpm_ref) ??
              "16분음표 비율 참고"}
          </span>
          <span>
            기준 {formatSec(ev.t_ref)} → 합주 {formatSec(ev.t_perf)}
          </span>
        </div>
      </div>
    );
  })();

  return (
    <article className="panel chart-card">
      <div className="chart-header">
        <div>
          <h3 className="chart-title">
            개별 박자 흔들림 분포{" "}
            <span className="metric-abbr">타이밍 편차 δ</span>
          </h3>
          <p className="chart-subtitle">
            전체 템포 차이를 제외한 각 박자의 어긋남 — ±{flagDeltaMs}ms 점선
            (위: 박자 밀림/늦음 · 아래: 박자 앞섬/빠름)
          </p>
        </div>
        <div className="chart-legend-inline">
          <span className="legend-item">
            <span className="swatch swatch-ink" /> 기준 범위 내
          </span>
          <span className="legend-item">
            <span className="swatch swatch-red" /> ±{flagDeltaMs}ms 초과
          </span>
          <span className="legend-item">
            <span className="swatch swatch-shade" /> 박자 흔들림
          </span>
          <span className="legend-item">
            <span className="swatch swatch-shade-amber" /> 템포 이탈
          </span>
          <span className="legend-item">
            <span className="swatch swatch-shade-purple" /> 매칭률 낮음
          </span>
          {hasExcludedSections && (
            <span className="legend-item">
              <span className="swatch swatch-shade-neutral" /> 평가 제외
              (무음·편곡 차이)
            </span>
          )}
        </div>
      </div>

      {result.events.length === 0 ? (
        <div className="chart-empty">
          비교할 수 있는 박자(어택)가 감지되지 않았습니다.
        </div>
      ) : (
        <PlotlyChart
          data={data}
          layout={layout}
          xRange={xRange}
          defaultXRange={fullBounds}
          onXRangeChange={onXRangeChange}
          scrubX={scrubX}
          onScrubXChange={onScrubXChange}
          onHoverPoint={setHoverInfo}
          hideNativeHoverText
          overlay={tooltipOverlay}
        />
      )}
    </article>
  );
}
