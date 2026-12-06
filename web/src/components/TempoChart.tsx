import { useMemo } from "react";
import type { Annotations, Data, Layout, Shape } from "plotly.js";
import {
  formatClock,
  formatSec,
  getPerfBpm,
  getSectionTimeRange,
  getTempoDirectionWord,
  getThresholds,
  getTimelineBounds,
  mergeIntervals,
  sectionKey,
} from "../lib/analysis";
import type { AnalyzeResult, SectionMetrics } from "../types/analyze";
import { PlotlyChart } from "./PlotlyChart";

interface TempoChartProps {
  result: AnalyzeResult;
  xRange: [number, number] | null;
  selectedSection: SectionMetrics | null;
  onXRangeChange: (range: [number, number] | null) => void;
}

export function TempoChart({
  result,
  xRange,
  selectedSection,
  onXRangeChange,
}: TempoChartProps) {
  const { flagTempoPct } = getThresholds(result);
  const fullBounds = useMemo(() => getTimelineBounds(result), [result]);
  const refOrigin = result.meta.ref.range[0];
  const bpmRef = result.meta.bpm_ref;

  const data = useMemo<Data[]>(() => {
    const x = result.tempo.map((tp) => tp.ref_center_sec);
    const y = result.tempo.map((tp) => tp.tempo_dev_pct);
    const markerColors = result.tempo.map((tp) => {
      if (tp.tempo_dev_pct === null) return "#a1a1aa";
      return Math.abs(tp.tempo_dev_pct) > flagTempoPct ? "#c2410c" : "#18181b";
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
          color: "#18181b",
          width: 2.4,
        },
        marker: {
          size: 8,
          color: markerColors,
          line: { color: "#ffffff", width: 1.5 },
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
  }, [result.tempo, flagTempoPct, bpmRef, refOrigin]);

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
        fillcolor: "rgba(245, 158, 11, 0.14)",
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
          fillcolor: "rgba(24, 24, 27, 0.08)",
          line: { color: "rgba(24, 24, 27, 0.78)", width: 1.5 },
        });
      }
    }

    // Subtle bar boundary lines when <= 24 bars are visible
    const viewRange = xRange ?? fullBounds;
    const visibleBars = result.bars.filter(
      (b) => b.ref_start >= viewRange[0] - 0.01 && b.ref_start <= viewRange[1] + 0.01
    );
    if (visibleBars.length > 0 && visibleBars.length <= 24) {
      for (const b of visibleBars) {
        shapes.push({
          type: "line",
          xref: "x",
          yref: "paper",
          x0: b.ref_start,
          x1: b.ref_start,
          y0: 0,
          y1: 1,
          layer: "below",
          line: { color: "rgba(148, 163, 184, 0.35)", width: 1, dash: "dot" },
        });
        annotations.push({
          xref: "x",
          yref: "paper",
          x: b.ref_start,
          y: 1.01,
          text: `${b.bar}m`,
          showarrow: false,
          xanchor: "left",
          yanchor: "bottom",
          font: { size: 9, color: "#64748b" },
        });
      }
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
      line: { color: "#475569", width: 1.5 },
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
        line: { color: "#d97706", width: 1.25, dash: "dash" },
      },
      {
        type: "line",
        xref: "paper",
        yref: "y",
        x0: 0,
        x1: 1,
        y0: -flagTempoPct,
        y1: -flagTempoPct,
        line: { color: "#d97706", width: 1.25, dash: "dash" },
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
        text: `+${flagTempoPct}%`,
        showarrow: false,
        xanchor: "right",
        yanchor: "bottom",
        font: { size: 12, color: "#b45309" },
      },
      {
        xref: "paper",
        yref: "y",
        x: 0.995,
        y: -flagTempoPct,
        text: `-${flagTempoPct}%`,
        showarrow: false,
        xanchor: "right",
        yanchor: "top",
        font: { size: 12, color: "#b45309" },
      },
      {
        xref: "paper",
        yref: "paper",
        x: 0.01,
        y: 0.98,
        text: "▲ 기준 음원보다 빠름 (달림)",
        showarrow: false,
        xanchor: "left",
        yanchor: "top",
        font: { size: 12, color: "#18181b" },
        bgcolor: "rgba(255, 255, 255, 0.88)",
      },
      {
        xref: "paper",
        yref: "paper",
        x: 0.01,
        y: 0.02,
        text: "▼ 기준 음원보다 느림 (처짐)",
        showarrow: false,
        xanchor: "left",
        yanchor: "bottom",
        font: { size: 12, color: "#b45309" },
        bgcolor: "rgba(255, 255, 255, 0.85)",
      }
    );

    return {
      height: 274,
      margin: { t: 26, r: 22, b: 46, l: 64 },
      paper_bgcolor: "transparent",
      plot_bgcolor: "#ffffff",
      font: {
        family: "'BusanDandiGothic', -apple-system, sans-serif",
        size: 13,
        color: "#18181b",
      },
      showlegend: false,
      hovermode: "closest",
      xaxis: {
        title: {
          text:
            refOrigin > 0
              ? `분석 구간 시각 (초 · 원본 시작 ${formatClock(refOrigin, true)})`
              : "기준 음원 시각 (초)",
        },
        gridcolor: "#ece4e3",
        zeroline: false,
      },
      yaxis: {
        title: { text: "템포 차이 (%)" },
        gridcolor: "#ece4e3",
        zeroline: false,
        range: [-maxAbsY, maxAbsY],
      },
      shapes,
      annotations,
    };
  }, [result, selectedSection, flagTempoPct, xRange, fullBounds, refOrigin]);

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
        />
      )}
    </article>
  );
}
