import type { CSSProperties } from "react";
import type { PlotlyHoverInfo } from "../components/PlotlyChart";
import type { BarBoundary } from "../types/analyze";
import { formatClock } from "./analysis";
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

/**
 * Build adaptive bar-based x-axis ticks and vertical guide lines.
 * - Step is chosen from currently visible bars so labels never crowd or disappear on long songs.
 * - Tick arrays are generated across ALL bars so left/right panning never leaves empty tick regions.
 * - Returns null when bars is empty so charts fall back safely to seconds axis.
 */
export function buildAdaptiveBarAxis(
  bars: BarBoundary[],
  viewRange: [number, number],
  refOrigin: number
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
      const secLabel =
        refOrigin > 0
          ? formatClock(refOrigin + b.ref_start, showTenths)
          : b.ref_start >= 60
            ? formatClock(b.ref_start, false)
            : `${showTenths ? b.ref_start.toFixed(1) : Math.round(b.ref_start)}초`;
      ticktext.push(`<b>${b.bar}마디</b><br>${secLabel}`);
    }

    // Draw all bars when <= 32 visible; otherwise only draw stepped phrase lines to avoid clutter
    if (visibleCount <= 32 || isTick) {
      lineBars.push({ x: b.ref_start, isPhrase });
    }
  }

  return { tickvals, ticktext, lineBars, step };
}
