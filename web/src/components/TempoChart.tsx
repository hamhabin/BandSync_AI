import { useMemo, useState } from "react";
import type { Annotations, Data, Layout, Shape } from "plotly.js";
import {
  formatClock,
  formatPct,
  formatSec,
  getPerfBpm,
  getSectionTimeRange,
  getTempoDirectionWord,
  getThresholds,
  getTimelineBounds,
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

interface TempoChartProps {
  result: AnalyzeResult;
  xRange: [number, number] | null;
  selectedSection: SectionMetrics | null;
  onXRangeChange: (range: [number, number] | null) => void;
  scrubX?: number | null;
  onScrubXChange?: (x: number | null) => void;
  /** Issue #7: x-axis display unit shared by both charts (default "bar"). */
  xUnit?: XAxisUnit;
}

export function TempoChart({
  result,
  xRange,
  selectedSection,
  onXRangeChange,
  scrubX = null,
  onScrubXChange,
  xUnit = "bar",
}: TempoChartProps) {
  const { theme } = useTheme();
  const palette = useMemo(() => getChartPalette(theme), [theme]);
  const [hoverInfo, setHoverInfo] = useState<PlotlyHoverInfo | null>(null);
  const { flagTempoPct } = getThresholds(result);
  const fullBounds = useMemo(() => getTimelineBounds(result), [result]);
  const refOrigin = result.meta.ref.range[0];
  const bpmRef = result.meta.bpm_ref;

  const data = useMemo<Data[]>(() => {
    const x = result.tempo.map((tp) => tp.ref_center_sec);
    const y = result.tempo.map((tp) => tp.tempo_dev_pct);
    const markerColors = result.tempo.map((tp) => {
      if (tp.tempo_dev_pct === null) return palette.mutedDot;
      return Math.abs(tp.tempo_dev_pct) > flagTempoPct
        ? palette.amber
        : palette.ink;
    });
    const customdata = result.tempo.map((tp) => {
      const dir = getTempoDirectionWord(tp.tempo_dev_pct);
      const perfBpm = getPerfBpm(bpmRef, tp.tempo_dev_pct);
      const timeLabel =
        refOrigin > 0
          ? `${formatSec(tp.ref_center_sec)} (원본 ${formatClock(refOrigin + tp.ref_center_sec, true)})`
          : formatSec(tp.ref_center_sec);
      return [
        `${tp.bar_start}–${tp.bar_end}마디`,
        timeLabel,
        dir ? ` (${dir})` : "",
        perfBpm !== null ? `약 ${perfBpm.toFixed(1)} BPM` : "계산 불가",
        tp.r !== null ? tp.r.toFixed(3) : "—",
      ];
    });

    return [
      {
        type: "scatter",
        mode: "lines+markers",
        name: "템포 차이 (%)",
        x,
        y,
        connectgaps: false,
        line: {
          color: palette.ink,
          width: 2.5,
        },
        marker: {
          size: 8.5,
          color: markerColors,
          line: { color: palette.markerRing, width: 1.6 },
        },
        customdata,
        hovertemplate:
          "<b>%{customdata[0]}</b><br>" +
          "기준 시각: %{customdata[1]}<br>" +
          "템포 차이: <b>%{y:+.2f}%</b>%{customdata[2]}<br>" +
          "환산 속도: %{customdata[3]} (기준 " +
          bpmRef.toFixed(1) +
          " BPM · r=%{customdata[4]})" +
          "<extra></extra>",
      },
    ];
  }, [result.tempo, flagTempoPct, bpmRef, refOrigin, palette]);

  const layout = useMemo<Partial<Layout>>(() => {
    const shapes: Partial<Shape>[] = [];
    const annotations: Partial<Annotations>[] = [];
    const selectedKey = selectedSection ? sectionKey(selectedSection) : null;

    // Merge overlapping tempo-flagged intervals so sliding windows don't muddy alpha
    const tempoFlagRanges: [number, number][] = [];
    for (const sec of result.sections) {
      if (selectedKey === sectionKey(sec)) continue;
      if (!sec.flags.includes("tempo")) continue;
      const secRange = getSectionTimeRange(sec, result.bars, result);
      if (secRange) tempoFlagRanges.push(secRange);
    }

    for (const interval of mergeIntervals(tempoFlagRanges)) {
      shapes.push({
        type: "rect",
        xref: "x",
        yref: "paper",
        x0: interval.start,
        x1: interval.end,
        y0: 0,
        y1: 1,
        layer: "below",
        fillcolor: palette.amberFillTempo,
        line: { width: 0 },
      });
    }

    // Selected section highlight always rendered on top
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

    // Subtle horizontal reference range band (-flag_tempo_pct ~ +flag_tempo_pct)
    shapes.push({
      type: "rect",
      xref: "paper",
      yref: "y",
      x0: 0,
      x1: 1,
      y0: -flagTempoPct,
      y1: flagTempoPct,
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

    // 0% reference line
    shapes.push({
      type: "line",
      xref: "paper",
      yref: "y",
      x0: 0,
      x1: 1,
      y0: 0,
      y1: 0,
      line: { color: palette.zeroLine, width: 1.5 },
    });

    // +flag_tempo_pct and -flag_tempo_pct reference lines
    shapes.push(
      {
        type: "line",
        xref: "paper",
        yref: "y",
        x0: 0,
        x1: 1,
        y0: flagTempoPct,
        y1: flagTempoPct,
        line: { color: palette.amberDash, width: 1.25, dash: "dash" },
      },
      {
        type: "line",
        xref: "paper",
        yref: "y",
        x0: 0,
        x1: 1,
        y0: -flagTempoPct,
        y1: -flagTempoPct,
        line: { color: palette.amberDash, width: 1.25, dash: "dash" },
      }
    );

    let maxAbsY = flagTempoPct * 1.45;
    for (const tp of result.tempo) {
      if (tp.tempo_dev_pct !== null && Number.isFinite(tp.tempo_dev_pct)) {
        const candidate = Math.abs(tp.tempo_dev_pct) * 1.25;
        if (candidate > maxAbsY) maxAbsY = candidate;
      }
    }

    // Threshold + direction annotations (U1)
    annotations.push(
      {
        xref: "paper",
        yref: "y",
        x: 0.995,
        y: flagTempoPct,
        text: `+${flagTempoPct}% 기준`,
        showarrow: false,
        xanchor: "right",
        yanchor: "bottom",
        font: { size: 11, color: palette.amberText },
      },
      {
        xref: "paper",
        yref: "y",
        x: 0.995,
        y: 0,
        text: "0% 원곡",
        showarrow: false,
        xanchor: "right",
        yanchor: "bottom",
        font: { size: 10.5, color: palette.barLabelStrong },
      },
      {
        xref: "paper",
        yref: "y",
        x: 0.995,
        y: -flagTempoPct,
        text: `-${flagTempoPct}% 기준`,
        showarrow: false,
        xanchor: "right",
        yanchor: "top",
        font: { size: 11, color: palette.amberText },
      },
      {
        xref: "paper",
        yref: "paper",
        x: 0.01,
        y: 0.98,
        text: "▲ 원곡보다 빠름 (달림)",
        showarrow: false,
        xanchor: "left",
        yanchor: "top",
        font: { size: 11.5, color: palette.text },
        bgcolor: palette.annoBg,
      },
      {
        xref: "paper",
        yref: "paper",
        x: 0.01,
        y: 0.02,
        text: "▼ 원곡보다 느림 (처짐)",
        showarrow: false,
        xanchor: "left",
        yanchor: "bottom",
        font: { size: 11.5, color: palette.amberText },
        bgcolor: palette.annoBgMuted,
      }
    );

    return {
      height: 292,
      margin: { t: 18, r: 22, b: xAxis.marginBottom, l: 64 },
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
      showlegend: false,
      hovermode: "closest",
      xaxis: {
        ...xAxis.axis,
        zeroline: false,
      },
      yaxis: {
        title: { text: "템포 차이 (%)" },
        gridcolor: palette.grid,
        zeroline: false,
        range: [-maxAbsY, maxAbsY],
      },
      shapes,
      annotations,
    };
  }, [result, selectedSection, flagTempoPct, xRange, fullBounds, refOrigin, palette, xUnit]);

  const hoveredTempoPoint = useMemo(() => {
    if (!hoverInfo || hoverInfo.traceIndex !== 0) return null;
    return result.tempo[hoverInfo.pointIndex] ?? null;
  }, [hoverInfo, result.tempo]);

  // Window start/end (sec) from bar boundaries, for "8–11마디 · 0:14" style labels
  const hoveredWindowRange = useMemo<[number, number] | null>(() => {
    if (!hoveredTempoPoint) return null;
    const startBar = result.bars.find((b) => b.bar === hoveredTempoPoint.bar_start);
    const endBar = result.bars.find((b) => b.bar === hoveredTempoPoint.bar_end);
    return startBar && endBar ? [startBar.ref_start, endBar.ref_end] : null;
  }, [hoveredTempoPoint, result.bars]);

  const tooltipOverlay =
    hoverInfo && hoveredTempoPoint ? (
      <div
        className="chart-tooltip-card"
        style={getTooltipCardStyle(hoverInfo)}
        role="status"
      >
        <div className="chart-tooltip-head">
          <span className="chart-tooltip-title">
            {formatBarClockLabel(
              `${hoveredTempoPoint.bar_start}–${hoveredTempoPoint.bar_end}`,
              hoveredWindowRange?.[0] ?? hoveredTempoPoint.ref_center_sec,
              refOrigin
            )}
          </span>
          <span
            className={`pill ${
              hoveredTempoPoint.tempo_dev_pct !== null &&
              Math.abs(hoveredTempoPoint.tempo_dev_pct) > flagTempoPct
                ? "pill-warn"
                : "pill-ok"
            }`}
          >
            {hoveredTempoPoint.tempo_dev_pct !== null &&
            Math.abs(hoveredTempoPoint.tempo_dev_pct) > flagTempoPct
              ? `±${flagTempoPct}% 초과`
              : "기준 범위 내"}
          </span>
        </div>
        <div
          className={`chart-tooltip-value ${
            hoveredTempoPoint.tempo_dev_pct !== null &&
            Math.abs(hoveredTempoPoint.tempo_dev_pct) > flagTempoPct
              ? "is-warn"
              : ""
          }`}
        >
          {formatPct(hoveredTempoPoint.tempo_dev_pct, true)}
          {hoveredTempoPoint.tempo_dev_pct !== null && (
            <span className="chart-tooltip-dir">
              {getTempoDirectionWord(hoveredTempoPoint.tempo_dev_pct)}
            </span>
          )}
        </div>
        <div className="chart-tooltip-meta">
          <span>
            {hoveredWindowRange
              ? `구간 ${formatClock(refOrigin + hoveredWindowRange[0])} ~ ${formatClock(refOrigin + hoveredWindowRange[1])}`
              : `기준 시각 ${formatClock(refOrigin + hoveredTempoPoint.ref_center_sec, true)}`}
          </span>
          <span>
            {(() => {
              const perfBpm = getPerfBpm(bpmRef, hoveredTempoPoint.tempo_dev_pct);
              return perfBpm !== null
                ? `환산 ${perfBpm.toFixed(1)} BPM (원곡 ${bpmRef.toFixed(1)} BPM)`
                : "속도 계산 불가";
            })()}
          </span>
        </div>
      </div>
    ) : null;

  return (
    <article className="panel chart-card">
      <div className="chart-header">
        <div>
          <h3 className="chart-title">
            구간별 템포 변화 <span className="metric-abbr">Tempo Deviation</span>
          </h3>
          <p className="chart-subtitle">
            기준 음원(원곡) 대비 구간 속도 차이 — 0% 기준선과 ±{flagTempoPct}%
            이탈 점선 (위: 빠름 / 아래: 느림)
          </p>
        </div>
        <div className="chart-legend-inline">
          <span className="legend-item">
            <span className="swatch swatch-ink" /> 기준 범위 내
          </span>
          <span className="legend-item">
            <span className="swatch swatch-amber" /> ±{flagTempoPct}% 초과
          </span>
          <span className="legend-item">
            <span className="swatch swatch-shade-amber" /> 템포 이탈 구간
          </span>
        </div>
      </div>

      {result.tempo.length === 0 ? (
        <div className="chart-empty">표시할 템포 구간 데이터가 없습니다.</div>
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
