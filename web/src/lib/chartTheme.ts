import type { CSSProperties } from "react";
import type { PlotlyHoverInfo } from "../components/PlotlyChart";
import type { BarBoundary } from "../types/analyze";
import { findBarAtTime, formatClock } from "./analysis";
import type { XAxisUnit } from "./axisUnit";
import type { ThemeMode } from "./theme";

export interface ChartPalette {
  plotBg: string;
  text: string;
  ink: string;
  mutedDot: string;
  barLabel: string;
  barLabelStrong: string;
  unmatched: string;
  sdBar: string;
  markerRing: string;
  grid: string;
  barLine: string;
  barPhraseLine: string;
  safeBandFill: string;
  zeroLine: string;
  zeroLineBar: string;
  amber: string;
  amberDash: string;
  amberText: string;
  amberFillTempo: string;
  amberFillTiming: string;
  red: string;
  redText: string;
  redFill: string;
  lowCovFill: string;
  /** Sections excluded from evaluation (no_onsets / arrangement_diff). */
  excludedFill: string;
  selectedFill: string;
  selectedLine: string;
  annoBg: string;
  annoBgMuted: string;
  hoverBg: string;
  hoverBorder: string;
  hoverText: string;
}

const DARK_CHART_PALETTE: ChartPalette = {
  plotBg: "#121316",
  text: "#f2f1ee",
  ink: "#f2f1ee",
  mutedDot: "#7b7d82",
  barLabel: "#8c8e94",
  barLabelStrong: "#b4b6bc",
  unmatched: "#8c8e94",
  sdBar: "#686a70",
  markerRing: "#121316",
  grid: "rgba(242, 241, 238, 0.07)",
  barLine: "rgba(242, 241, 238, 0.11)",
  barPhraseLine: "rgba(242, 241, 238, 0.24)",
  safeBandFill: "rgba(242, 241, 238, 0.032)",
  zeroLine: "rgba(242, 241, 238, 0.38)",
  zeroLineBar: "rgba(242, 241, 238, 0.32)",
  amber: "#d6a468",
  amberDash: "#d6a468",
  amberText: "#d6a468",
  amberFillTempo: "rgba(214, 164, 104, 0.1)",
  amberFillTiming: "rgba(214, 164, 104, 0.1)",
  red: "#df6c6c",
  redText: "#df6c6c",
  redFill: "rgba(223, 108, 108, 0.12)",
  lowCovFill: "rgba(126, 168, 162, 0.12)",
  excludedFill: "rgba(140, 142, 148, 0.16)",
  selectedFill: "rgba(242, 241, 238, 0.1)",
  selectedLine: "rgba(242, 241, 238, 0.72)",
  annoBg: "rgba(18, 19, 22, 0.84)",
  annoBgMuted: "rgba(18, 19, 22, 0.84)",
  hoverBg: "#1d1f25",
  hoverBorder: "rgba(242, 241, 238, 0.42)",
  hoverText: "#f2f1ee",
};

const LIGHT_CHART_PALETTE: ChartPalette = {
  plotBg: "#ffffff",
  text: "#18181b",
  ink: "#18181b",
  mutedDot: "#a1a1aa",
  barLabel: "#64748b",
  barLabelStrong: "#475569",
  unmatched: "#64748b",
  sdBar: "#71717a",
  markerRing: "#ffffff",
  grid: "#ece4e3",
  barLine: "rgba(148, 163, 184, 0.32)",
  barPhraseLine: "rgba(100, 116, 139, 0.48)",
  safeBandFill: "rgba(17, 17, 19, 0.028)",
  zeroLine: "#475569",
  zeroLineBar: "#524d4e",
  amber: "#c2410c",
  amberDash: "#d97706",
  amberText: "#b45309",
  amberFillTempo: "rgba(245, 158, 11, 0.14)",
  amberFillTiming: "rgba(245, 158, 11, 0.12)",
  red: "#dc2626",
  redText: "#b91c1c",
  redFill: "rgba(239, 68, 68, 0.13)",
  lowCovFill: "rgba(147, 51, 234, 0.11)",
  excludedFill: "rgba(113, 113, 122, 0.14)",
  selectedFill: "rgba(24, 24, 27, 0.08)",
  selectedLine: "rgba(24, 24, 27, 0.78)",
  annoBg: "rgba(255, 255, 255, 0.88)",
  annoBgMuted: "rgba(255, 255, 255, 0.85)",
  hoverBg: "#ffffff",
  hoverBorder: "#c8bcbc",
  hoverText: "#111113",
};

export function getChartPalette(theme: ThemeMode): ChartPalette {
  return theme === "light" ? LIGHT_CHART_PALETTE : DARK_CHART_PALETTE;
}

/** Position floating HTML tooltip card near the hovered point without clipping plot bounds. */
export function getTooltipCardStyle(info: PlotlyHoverInfo): CSSProperties {
  const cardWidth = 252;
  const cardHeight = 118;
  const placeLeft =
    info.pixelX + 16 + cardWidth > info.plotLeft + info.plotWidth;
  const left = placeLeft
    ? Math.max(info.plotLeft + 4, info.pixelX - 14)
    : Math.min(info.plotLeft + info.plotWidth - cardWidth - 4, info.pixelX + 14);

  const placeBelow = info.pixelY - cardHeight - 10 < info.plotTop;
  const top = placeBelow
    ? Math.min(info.plotTop + info.plotHeight - cardHeight - 4, info.pixelY + 14)
    : Math.max(info.plotTop + 4, info.pixelY - cardHeight - 10);

  return {
    left: `${left}px`,
    top: `${top}px`,
    transform: placeLeft ? "translateX(-100%)" : undefined,
  };
}

/** Find item with minimum |getX(item) - targetX|; returns index or -1. */
export function findNearestIndex<T>(
  items: readonly T[],
  targetX: number,
  getX: (item: T) => number
): number {
  if (items.length === 0) return -1;
  let bestIdx = 0;
  let bestDist = Math.abs(getX(items[0]!) - targetX);
  for (let i = 1; i < items.length; i++) {
    const d = Math.abs(getX(items[i]!) - targetX);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export interface AdaptiveBarAxis {
  tickvals: number[];
  ticktext: string[];
  lineBars: Array<{ x: number; isPhrase: boolean }>;
  step: number;
}

/** Small muted second line used under the primary tick label (opposite unit). */
function subLabel(text: string, color: string): string {
  return `<span style="font-size:10px;color:${color}">${text}</span>`;
}

/** Clock label in the original-file timeline (m:ss). */
function clockAt(t: number, refOrigin: number, showTenths: boolean): string {
  return formatClock(refOrigin + t, showTenths);
}

/**
 * Hover/tooltip label that shows both units, e.g. "12마디 · 2:35" (Issue #7).
 * `barText` may be a single bar ("12") or a range ("8–11").
 */
export function formatBarClockLabel(
  barText: string | number | null,
  t: number,
  refOrigin: number,
  showTenths = false
): string {
  const clock = clockAt(t, refOrigin, showTenths);
  return barText === null || barText === "" ? clock : `${barText}마디 · ${clock}`;
}

/**
 * Build adaptive bar-based x-axis ticks and vertical guide lines.
 * - Step is chosen from currently visible bars so labels never crowd or disappear on long songs.
 * - Tick arrays are generated across ALL bars so left/right panning never leaves empty tick regions.
 * - Primary label is the bar number; the second (muted) line is the m:ss clock.
 * - Returns null when bars is empty so charts fall back safely to the time axis.
 */
export function buildAdaptiveBarAxis(
  bars: BarBoundary[],
  viewRange: [number, number],
  refOrigin: number,
  subColor = "#8c8e94"
): AdaptiveBarAxis | null {
  if (bars.length === 0) return null;

  const visibleCount = Math.max(
    1,
    bars.filter(
      (b) =>
        b.ref_start >= viewRange[0] - 0.01 && b.ref_start <= viewRange[1] + 0.01
    ).length
  );

  let step = 1;
  if (visibleCount > 128) step = 16;
  else if (visibleCount > 64) step = 8;
  else if (visibleCount > 32) step = 4;
  else if (visibleCount > 16) step = 2;

  const viewSpan = Math.max(0.5, viewRange[1] - viewRange[0]);
  const showTenths = viewSpan <= 14;
  const firstBarNum = bars[0]!.bar;

  const tickvals: number[] = [];
  const ticktext: string[] = [];
  const lineBars: Array<{ x: number; isPhrase: boolean }> = [];

  for (const b of bars) {
    const offset = b.bar - firstBarNum;
    const isPhrase = offset % 4 === 0;
    const isTick = offset % step === 0;

    if (isTick) {
      tickvals.push(b.ref_start);
      ticktext.push(
        `<b>${b.bar}마디</b><br>${subLabel(clockAt(b.ref_start, refOrigin, showTenths), subColor)}`
      );
    }

    // Draw all bars when <= 32 visible; otherwise only draw stepped phrase lines to avoid clutter
    if (visibleCount <= 32 || isTick) {
      lineBars.push({ x: b.ref_start, isPhrase });
    }
  }

  return { tickvals, ticktext, lineBars, step };
}

const TIME_TICK_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
const MAX_TIME_TICKS = 10;

/**
 * Build m:ss time-axis ticks (Issue #7 "시간" mode).
 * Ticks sit on round clock values of the ORIGINAL file (refOrigin + t) and span the
 * full timeline so panning never shows an empty axis. When bars exist, the muted
 * second line shows the bar that contains each tick (e.g. "12마디").
 */
export function buildTimeAxis(
  bars: BarBoundary[],
  viewRange: [number, number],
  fullBounds: [number, number],
  refOrigin: number,
  subColor = "#8c8e94"
): { tickvals: number[]; ticktext: string[] } {
  const viewSpan = Math.max(0.5, viewRange[1] - viewRange[0]);
  const step =
    TIME_TICK_STEPS.find((s) => viewSpan / s <= MAX_TIME_TICKS) ??
    TIME_TICK_STEPS[TIME_TICK_STEPS.length - 1]!;
  const showTenths = step < 1;

  const tickvals: number[] = [];
  const ticktext: string[] = [];
  const absStart = refOrigin + fullBounds[0];
  const absEnd = refOrigin + fullBounds[1];
  const first = Math.ceil((absStart - 1e-6) / step) * step;

  for (let k = 0, abs = first; abs <= absEnd + 1e-6 && k < 5000; k++, abs = first + k * step) {
    const t = abs - refOrigin;
    tickvals.push(t);
    const bar = bars.length > 0 ? findBarAtTime(bars, t) : null;
    const primary = `<b>${formatClock(abs, showTenths)}</b>`;
    ticktext.push(bar ? `${primary}<br>${subLabel(`${bar.bar}마디`, subColor)}` : primary);
  }

  return { tickvals, ticktext };
}

export interface ChartXAxis {
  /** Plotly xaxis props (without zeroline). */
  axis: Record<string, unknown>;
  /** Bar guide lines (drawn in both units so phrases stay visible). */
  lineBars: Array<{ x: number; isPhrase: boolean }>;
  /** Bottom margin that fits two-line tick labels + title. */
  marginBottom: number;
}

/** Shared x-axis config for TempoChart / TimingChart in either unit (Issue #7). */
export function buildChartXAxis(params: {
  bars: BarBoundary[];
  viewRange: [number, number];
  fullBounds: [number, number];
  refOrigin: number;
  unit: XAxisUnit;
  palette: ChartPalette;
}): ChartXAxis {
  const { bars, viewRange, fullBounds, refOrigin, unit, palette } = params;
  const barAxis = buildAdaptiveBarAxis(bars, viewRange, refOrigin, palette.barLabel);
  const originNote =
    refOrigin >= 0.05 ? ` · 원본 ${formatClock(refOrigin, true)}부터` : "";
  const tickfont = { size: 11, color: palette.barLabelStrong };

  if (unit === "bar" && barAxis) {
    return {
      axis: {
        tickmode: "array",
        tickvals: barAxis.tickvals,
        ticktext: barAxis.ticktext,
        showgrid: false,
        tickfont,
        title: { text: `마디 (아래: 분:초${originNote})`, standoff: 10 },
      },
      lineBars: barAxis.lineBars,
      marginBottom: 68,
    };
  }

  const time = buildTimeAxis(bars, viewRange, fullBounds, refOrigin, palette.barLabel);
  return {
    axis: {
      tickmode: "array",
      tickvals: time.tickvals,
      ticktext: time.ticktext,
      showgrid: true,
      gridcolor: palette.grid,
      tickfont,
      title: {
        text: barAxis ? `시간 (분:초${originNote} · 아래: 마디)` : `시간 (분:초${originNote})`,
        standoff: 10,
      },
    },
    lineBars: barAxis?.lineBars ?? [],
    marginBottom: barAxis ? 68 : 52,
  };
}
