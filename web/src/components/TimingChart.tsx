import { useMemo } from "react";
import type { Annotations, Data, Layout, Shape } from "plotly.js";
import {
  formatClock,
  formatSec,
  getDeltaDirectionWord,
  getSectionTimeRange,
  getThresholds,
  getTimelineBounds,
  mergeIntervals,
  sectionKey,
} from "../lib/analysis";
import type { AnalyzeResult, SectionMetrics } from "../types/analyze";
import { PlotlyChart } from "./PlotlyChart";

interface TimingChartProps {
  result: AnalyzeResult;
  xRange: [number, number] | null;
  selectedSection: SectionMetrics | null;
  onXRangeChange: (range: [number, number] | null) => void;
}

export function TimingChart({
  result,
  xRange,
  selectedSection,
  onXRangeChange,
}: TimingChartProps) {
  const { flagDeltaMs, matchWindowMs } = getThresholds(result);
  const fullBounds = useMemo(() => getTimelineBounds(result), [result]);
  const refOrigin = result.meta.ref.range[0];
  const perfOrigin = result.meta.perf.range[0];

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
          size: 8,
          color: result.events.map((e) =>
            Math.abs(e.delta_ms) > flagDeltaMs ? "#dc2626" : "#18181b"
          ),
          line: { color: "#ffffff", width: 1 },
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
          size: 7,
          color: "#64748b",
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
  ]);

  const layout = useMemo<Partial<Layout>>(() => {
    const shapes: Partial<Shape>[] = [];
    const annotations: Partial<Annotations>[] = [];
    const selectedKey = selectedSection ? sectionKey(selectedSection) : null;

    // Group & merge overlapping intervals per flag priority so alpha doesn't stack 4x
    const timingRanges: [number, number][] = [];
    const lowCovRanges: [number, number][] = [];
    const tempoOnlyRanges: [number, number][] = [];

    for (const sec of result.sections) {
      if (selectedKey === sectionKey(sec)) continue;
      if (sec.flags.length === 0) continue;
      const secRange = getSectionTimeRange(sec, result.bars, result);
      if (!secRange) continue;

      if (sec.flags.includes("timing")) {
        timingRanges.push(secRange);
      } else if (sec.flags.includes("low_coverage")) {
        lowCovRanges.push(secRange);
      } else {
        tempoOnlyRanges.push(secRange);
      }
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
        fillcolor: "rgba(245, 158, 11, 0.12)",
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
        fillcolor: "rgba(147, 51, 234, 0.11)",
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
        fillcolor: "rgba(239, 68, 68, 0.13)",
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
          fillcolor: "rgba(24, 24, 27, 0.08)",
          line: { color: "rgba(24, 24, 27, 0.8)", width: 1.5 },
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

    // 0ms neutral line
    shapes.push({
      type: "line",
      xref: "paper",
      yref: "y",
      x0: 0,
      x1: 1,
      y0: 0,
      y1: 0,
      line: { color: "#475569", width: 1.2 },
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
        line: { color: "#dc2626", width: 1.25, dash: "dash" },
      },
      {
        type: "line",
        xref: "paper",
        yref: "y",
        x0: 0,
        x1: 1,
        y0: -flagDeltaMs,
        y1: -flagDeltaMs,
        line: { color: "#dc2626", width: 1.25, dash: "dash" },
      }
    );

    // Threshold + direction annotations (U1)
    annotations.push(
      {
        xref: "paper",
        yref: "y",
        x: 0.995,
        y: flagDeltaMs,
        text: `+${flagDeltaMs}ms`,
        showarrow: false,
        xanchor: "right",
        yanchor: "bottom",
        font: { size: 10, color: "#b91c1c" },
      },
      {
        xref: "paper",
        yref: "y",
        x: 0.995,
        y: -flagDeltaMs,
        text: `-${flagDeltaMs}ms`,
        showarrow: false,
        xanchor: "right",
        yanchor: "top",
        font: { size: 12, color: "#b91c1c" },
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
        font: { size: 12, color: "#b91c1c" },
        bgcolor: "rgba(255, 255, 255, 0.85)",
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
        font: { size: 12, color: "#18181b" },
        bgcolor: "rgba(255, 255, 255, 0.88)",
      }
    );

    return {
      height: 316,
      margin: { t: 58, r: 22, b: 46, l: 64 },
      paper_bgcolor: "transparent",
      plot_bgcolor: "#ffffff",
      font: {
        family: "'BusanDandiGothic', -apple-system, sans-serif",
        size: 13,
        color: "#18181b",
      },
      legend: {
        orientation: "h",
        x: 0,
        y: 1.24,
        font: { size: 12 },
      },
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
        title: { text: "박자 어긋남 δ (ms)" },
        gridcolor: "#ece4e3",
        zeroline: false,
        range: [-maxAbsDelta, maxAbsDelta],
      },
      shapes,
      annotations,
    };
  }, [result, selectedSection, flagDeltaMs, maxAbsDelta, xRange, fullBounds, refOrigin]);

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
        />
      )}
    </article>
  );
}
