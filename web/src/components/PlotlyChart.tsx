import { useEffect, useRef, useState, type ReactNode } from "react";
import Plotly from "plotly.js-basic-dist-min";
import type { Config, Data, Layout, PlotRelayoutEvent } from "plotly.js";

export interface PlotlyHoverInfo {
  traceIndex: number;
  pointIndex: number;
  x: number;
  y: number;
  pixelX: number;
  pixelY: number;
  plotLeft: number;
  plotTop: number;
  plotWidth: number;
  plotHeight: number;
}

interface PlotMetrics {
  plotLeft: number;
  plotTop: number;
  plotWidth: number;
  plotHeight: number;
  xMin: number;
  xMax: number;
}

interface PlotlyAxisLike {
  _offset?: number;
  _length?: number;
  range?: [number, number];
  l2p?: (val: number) => number;
}

type PlotlyHTMLElement = HTMLDivElement & {
  on?: (
    eventName: string,
    handler: (event?: Record<string, unknown>) => void
  ) => void;
  removeAllListeners?: (eventName: string) => void;
  _fullLayout?: {
    xaxis?: PlotlyAxisLike;
    yaxis?: PlotlyAxisLike;
  };
};

interface PlotlyChartProps {
  data: Data[];
  layout: Partial<Layout>;
  config?: Partial<Config>;
  xRange: [number, number] | null;
  defaultXRange: [number, number];
  onXRangeChange?: (range: [number, number] | null) => void;
  scrubX?: number | null;
  onScrubXChange?: (x: number | null) => void;
  onHoverPoint?: (info: PlotlyHoverInfo | null) => void;
  hideNativeHoverText?: boolean;
  overlay?: ReactNode;
  className?: string;
}

const RANGE_EPSILON = 1e-4;

function rangesEqual(
  a: [number, number] | null,
  b: [number, number] | null
): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return (
    Math.abs(a[0] - b[0]) < RANGE_EPSILON &&
    Math.abs(a[1] - b[1]) < RANGE_EPSILON
  );
}

function clampRangeToBounds(
  candidate: [number, number],
  bounds: [number, number]
): [number, number] | null {
  const [b0, b1] = bounds;
  const total = b1 - b0;
  if (!(total > 0)) return null;

  let r0 = Math.min(candidate[0], candidate[1]);
  let r1 = Math.max(candidate[0], candidate[1]);
  const span = r1 - r0;

  if (span >= total - 1e-3) {
    return null;
  }

  if (r0 < b0) {
    r0 = b0;
    r1 = Math.min(b1, b0 + span);
  }
  if (r1 > b1) {
    r1 = b1;
    r0 = Math.max(b0, b1 - span);
  }

  return [r0, r1];
}

function extractMetrics(
  el: PlotlyHTMLElement,
  fallbackRange: [number, number]
): PlotMetrics | null {
  const xaxis = el._fullLayout?.xaxis;
  const yaxis = el._fullLayout?.yaxis;
  if (
    !xaxis ||
    !yaxis ||
    typeof xaxis._offset !== "number" ||
    typeof xaxis._length !== "number" ||
    typeof yaxis._offset !== "number" ||
    typeof yaxis._length !== "number" ||
    xaxis._length <= 0 ||
    yaxis._length <= 0
  ) {
    return null;
  }
  const range =
    Array.isArray(xaxis.range) &&
    xaxis.range.length === 2 &&
    Number.isFinite(xaxis.range[0]) &&
    Number.isFinite(xaxis.range[1])
      ? ([xaxis.range[0], xaxis.range[1]] as [number, number])
      : fallbackRange;

  return {
    plotLeft: xaxis._offset,
    plotTop: yaxis._offset,
    plotWidth: xaxis._length,
    plotHeight: yaxis._length,
    xMin: range[0],
    xMax: range[1],
  };
}

function dataXToPixel(
  el: PlotlyHTMLElement,
  metrics: PlotMetrics,
  xVal: number
): number {
  const l2p = el._fullLayout?.xaxis?.l2p;
  if (typeof l2p === "function") {
    const px = l2p(xVal);
    if (Number.isFinite(px)) return metrics.plotLeft + px;
  }
  const span = metrics.xMax - metrics.xMin;
  if (!(span > 0)) return metrics.plotLeft;
  return metrics.plotLeft + ((xVal - metrics.xMin) / span) * metrics.plotWidth;
}

function dataYToPixel(
  el: PlotlyHTMLElement,
  metrics: PlotMetrics,
  yVal: number
): number {
  const l2p = el._fullLayout?.yaxis?.l2p;
  if (typeof l2p === "function") {
    const py = l2p(yVal);
    if (Number.isFinite(py)) return metrics.plotTop + py;
  }
  return metrics.plotTop + metrics.plotHeight * 0.5;
}

export function PlotlyChart({
  data,
  layout,
  config,
  xRange,
  defaultXRange,
  onXRangeChange,
  scrubX = null,
  onScrubXChange,
  onHoverPoint,
  hideNativeHoverText = false,
  overlay,
  className,
}: PlotlyChartProps) {
  const containerRef = useRef<PlotlyHTMLElement | null>(null);
  const currentRangeRef = useRef<[number, number] | null>(xRange);
  const defaultRangeRef = useRef<[number, number]>(defaultXRange);
  const onXRangeChangeRef = useRef(onXRangeChange);
  const onScrubXChangeRef = useRef(onScrubXChange);
  const onHoverPointRef = useRef(onHoverPoint);
  const programmaticCountRef = useRef(0);
  const listenerBoundRef = useRef(false);
  const hasRenderedRef = useRef(false);
  const isScrubDraggingRef = useRef(false);
  const [metrics, setMetrics] = useState<PlotMetrics | null>(null);

  currentRangeRef.current = xRange;
  defaultRangeRef.current = defaultXRange;
  onXRangeChangeRef.current = onXRangeChange;
  onScrubXChangeRef.current = onScrubXChange;
  onHoverPointRef.current = onHoverPoint;

  const isZoomed = xRange !== null;

  const restoreRange = (el: PlotlyHTMLElement, target: [number, number]) => {
    programmaticCountRef.current += 1;
    void Plotly.relayout(el, {
      "xaxis.range": [target[0], target[1]],
      "xaxis.autorange": false,
    }).finally(() => {
      programmaticCountRef.current = Math.max(
        0,
        programmaticCountRef.current - 1
      );
      setMetrics(extractMetrics(el, target));
    });
  };

  // Effect 1: Render data & layout with defaultXRange as baseline, then sync active xRange
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const mergedLayout: Partial<Layout> = {
      ...layout,
      dragmode: currentRangeRef.current !== null ? "pan" : false,
      xaxis: {
        ...layout.xaxis,
        range: [defaultXRange[0], defaultXRange[1]],
        autorange: false,
      },
      yaxis: {
        ...layout.yaxis,
        fixedrange: true,
      },
    };

    const mergedConfig: Partial<Config> = {
      responsive: true,
      displaylogo: false,
      doubleClick: false,
      scrollZoom: false,
      modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d", "zoom2d"],
      ...config,
    };

    const handleRelayout = (event?: Record<string, unknown>) => {
      const typed = event as PlotRelayoutEvent | undefined;
      if (!typed || programmaticCountRef.current > 0) return;
      const callback = onXRangeChangeRef.current;
      if (!callback) return;

      const raw = typed as Record<string, unknown>;

      if (raw["xaxis.autorange"] === true) {
        if (currentRangeRef.current !== null) {
          callback(null);
        } else {
          restoreRange(el, defaultRangeRef.current);
        }
        return;
      }

      let nextCandidate: [number, number] | null = null;
      const r0 = raw["xaxis.range[0]"];
      const r1 = raw["xaxis.range[1]"];
      if (typeof r0 === "number" && typeof r1 === "number") {
        nextCandidate = [r0, r1];
      } else {
        const arr = raw["xaxis.range"];
        if (
          Array.isArray(arr) &&
          arr.length === 2 &&
          typeof arr[0] === "number" &&
          typeof arr[1] === "number"
        ) {
          nextCandidate = [arr[0], arr[1]];
        }
      }

      if (!nextCandidate) return;

      const clamped = clampRangeToBounds(nextCandidate, defaultRangeRef.current);
      if (clamped === null) {
        if (currentRangeRef.current !== null) {
          callback(null);
        } else {
          restoreRange(el, defaultRangeRef.current);
        }
        return;
      }

      if (!rangesEqual(nextCandidate, clamped)) {
        restoreRange(el, clamped);
      }

      if (!rangesEqual(currentRangeRef.current, clamped)) {
        callback(clamped);
      }
    };

    const handleDoubleClick = () => {
      const callback = onXRangeChangeRef.current;
      if (currentRangeRef.current !== null && callback) {
        callback(null);
      } else {
        restoreRange(el, defaultRangeRef.current);
      }
    };

    const handleHover = (event?: Record<string, unknown>) => {
      const points = event?.points as
        | Array<{
            curveNumber?: number;
            pointIndex?: number;
            x?: unknown;
            y?: unknown;
          }>
        | undefined;
      if (!points || points.length === 0) return;
      const pt = points[0];
      if (typeof pt.x !== "number" || typeof pt.y !== "number") return;

      const curMetrics = extractMetrics(
        el,
        currentRangeRef.current ?? defaultRangeRef.current
      );
      if (!curMetrics) return;
      setMetrics(curMetrics);

      onScrubXChangeRef.current?.(pt.x);
      onHoverPointRef.current?.({
        traceIndex: typeof pt.curveNumber === "number" ? pt.curveNumber : 0,
        pointIndex: typeof pt.pointIndex === "number" ? pt.pointIndex : 0,
        x: pt.x,
        y: pt.y,
        pixelX: dataXToPixel(el, curMetrics, pt.x),
        pixelY: dataYToPixel(el, curMetrics, pt.y),
        plotLeft: curMetrics.plotLeft,
        plotTop: curMetrics.plotTop,
        plotWidth: curMetrics.plotWidth,
        plotHeight: curMetrics.plotHeight,
      });
    };

    const handleUnhover = () => {
      if (isScrubDraggingRef.current) return;
      onHoverPointRef.current?.(null);
    };

    let cancelled = false;
    programmaticCountRef.current += 1;
    void Plotly.react(el, data, mergedLayout, mergedConfig)
      .then(() => {
        if (cancelled) return;
        hasRenderedRef.current = true;
        if (!listenerBoundRef.current && el.on) {
          el.removeAllListeners?.("plotly_relayout");
          el.removeAllListeners?.("plotly_doubleclick");
          el.removeAllListeners?.("plotly_hover");
          el.removeAllListeners?.("plotly_unhover");
          el.on("plotly_relayout", handleRelayout);
          el.on("plotly_doubleclick", handleDoubleClick);
          el.on("plotly_hover", handleHover);
          el.on("plotly_unhover", handleUnhover);
          listenerBoundRef.current = true;
        }
        const active = currentRangeRef.current;
        if (active) {
          programmaticCountRef.current += 1;
          return Plotly.relayout(el, {
            "xaxis.range": [active[0], active[1]],
            "xaxis.autorange": false,
            dragmode: "pan",
          }).finally(() => {
            programmaticCountRef.current = Math.max(
              0,
              programmaticCountRef.current - 1
            );
            setMetrics(extractMetrics(el, active));
          });
        } else {
          setMetrics(extractMetrics(el, defaultRangeRef.current));
        }
      })
      .finally(() => {
        programmaticCountRef.current = Math.max(
          0,
          programmaticCountRef.current - 1
        );
      });

    return () => {
      cancelled = true;
    };
  }, [data, layout, config, defaultXRange]);

  // Effect 2: Synchronize xRange & dragmode changes via lightweight Plotly.relayout
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !hasRenderedRef.current) return;

    const target = xRange ?? defaultXRange;
    programmaticCountRef.current += 1;
    void Plotly.relayout(el, {
      "xaxis.range": [target[0], target[1]],
      "xaxis.autorange": false,
      dragmode: xRange !== null ? "pan" : false,
    }).finally(() => {
      programmaticCountRef.current = Math.max(
        0,
        programmaticCountRef.current - 1
      );
      setMetrics(extractMetrics(el, target));
    });
  }, [xRange, defaultXRange]);

  // Effect 3: ResizeObserver & cleanup
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const resizeObserver = new ResizeObserver(() => {
      if (el.offsetWidth > 0) {
        void Promise.resolve(Plotly.Plots.resize(el)).then(() => {
          setMetrics(
            extractMetrics(el, currentRangeRef.current ?? defaultRangeRef.current)
          );
        });
      }
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      el.removeAllListeners?.("plotly_relayout");
      el.removeAllListeners?.("plotly_doubleclick");
      el.removeAllListeners?.("plotly_hover");
      el.removeAllListeners?.("plotly_unhover");
      listenerBoundRef.current = false;
      hasRenderedRef.current = false;
      Plotly.purge(el);
    };
  }, []);

  // Pointer scrub on full-view timeline (like ReadingGuideDemo)
  const clientXToDataX = (clientX: number): number | null => {
    const el = containerRef.current;
    if (!el) return null;
    const activeBounds = currentRangeRef.current ?? defaultRangeRef.current;
    const curMetrics = extractMetrics(el, activeBounds);
    if (!curMetrics) return null;
    const rect = el.getBoundingClientRect();
    const relX = clientX - rect.left;
    if (
      relX < curMetrics.plotLeft - 8 ||
      relX > curMetrics.plotLeft + curMetrics.plotWidth + 8
    ) {
      return null;
    }
    const u = Math.max(
      0,
      Math.min(1, (relX - curMetrics.plotLeft) / curMetrics.plotWidth)
    );
    return curMetrics.xMin + u * (curMetrics.xMax - curMetrics.xMin);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (currentRangeRef.current !== null) return;
    if (e.button !== 0) return;
    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest(".modebar")) return;
    const xVal = clientXToDataX(e.clientX);
    if (xVal === null) return;
    isScrubDraggingRef.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    onScrubXChangeRef.current?.(xVal);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const targetEl = e.target as HTMLElement | null;
    if (!isScrubDraggingRef.current && targetEl?.closest(".modebar")) return;
    // In zoomed (pan) mode, let Plotly own dragging while still updating scrubX on normal hover
    if (currentRangeRef.current !== null && e.buttons !== 0) return;
    const xVal = clientXToDataX(e.clientX);
    if (xVal !== null) {
      onScrubXChangeRef.current?.(xVal);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubDraggingRef.current) return;
    isScrubDraggingRef.current = false;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  const handlePointerLeave = () => {
    if (isScrubDraggingRef.current) return;
    onHoverPointRef.current?.(null);
    onScrubXChangeRef.current?.(null);
  };

  const scrubPixelX = (() => {
    if (scrubX === null || !metrics || !containerRef.current) return null;
    if (scrubX < metrics.xMin - 1e-3 || scrubX > metrics.xMax + 1e-3) {
      return null;
    }
    const px = dataXToPixel(containerRef.current, metrics, scrubX);
    if (
      px < metrics.plotLeft - 1 ||
      px > metrics.plotLeft + metrics.plotWidth + 1
    ) {
      return null;
    }
    return px;
  })();

  return (
    <div
      className={`plotly-host-wrap ${isZoomed ? "is-pan-mode" : "is-scrub-mode"} ${
        hideNativeHoverText ? "plotly-host-custom-tip" : ""
      }`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={handlePointerLeave}
    >
      <div ref={containerRef} className={className ?? "plotly-host"} />
      {scrubPixelX !== null && metrics && (
        <div
          className="chart-scrub-line"
          style={{
            left: `${scrubPixelX}px`,
            top: `${metrics.plotTop}px`,
            height: `${metrics.plotHeight}px`,
          }}
          aria-hidden="true"
        />
      )}
      {overlay}
    </div>
  );
}
