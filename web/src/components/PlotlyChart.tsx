import { useEffect, useRef } from "react";
import Plotly from "plotly.js-basic-dist-min";
import type { Config, Data, Layout, PlotRelayoutEvent } from "plotly.js";

interface PlotlyChartProps {
  data: Data[];
  layout: Partial<Layout>;
  config?: Partial<Config>;
  xRange: [number, number] | null;
  defaultXRange: [number, number];
  onXRangeChange?: (range: [number, number] | null) => void;
  className?: string;
}

type PlotlyHTMLElement = HTMLDivElement & {
  on?: (eventName: string, handler: (event?: PlotRelayoutEvent) => void) => void;
  removeAllListeners?: (eventName: string) => void;
};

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

export function PlotlyChart({
  data,
  layout,
  config,
  xRange,
  defaultXRange,
  onXRangeChange,
  className,
}: PlotlyChartProps) {
  const containerRef = useRef<PlotlyHTMLElement | null>(null);
  const currentRangeRef = useRef<[number, number] | null>(xRange);
  const defaultRangeRef = useRef<[number, number]>(defaultXRange);
  const onXRangeChangeRef = useRef(onXRangeChange);
  const programmaticCountRef = useRef(0);
  const listenerBoundRef = useRef(false);
  const hasRenderedRef = useRef(false);

  currentRangeRef.current = xRange;
  defaultRangeRef.current = defaultXRange;
  onXRangeChangeRef.current = onXRangeChange;

  const restoreDefaultRange = (el: PlotlyHTMLElement) => {
    const [d0, d1] = defaultRangeRef.current;
    programmaticCountRef.current += 1;
    void Plotly.relayout(el, {
      "xaxis.range": [d0, d1],
      "xaxis.autorange": false,
    }).finally(() => {
      programmaticCountRef.current = Math.max(
        0,
        programmaticCountRef.current - 1
      );
    });
  };

  // Effect 1: Render data & layout with defaultXRange as initial baseline so Reset axes
  // always knows the full timeline, then immediately apply xRange if zoomed.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const mergedLayout: Partial<Layout> = {
      ...layout,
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
      modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d"],
      ...config,
    };

    const handleRelayout = (event?: PlotRelayoutEvent) => {
      if (!event || programmaticCountRef.current > 0) return;
      const callback = onXRangeChangeRef.current;
      if (!callback) return;

      const raw = event as Record<string, unknown>;

      if (raw["xaxis.autorange"] === true) {
        if (currentRangeRef.current !== null) {
          callback(null);
        } else {
          restoreDefaultRange(el);
        }
        return;
      }

      const r0 = raw["xaxis.range[0]"];
      const r1 = raw["xaxis.range[1]"];
      if (typeof r0 === "number" && typeof r1 === "number") {
        const next: [number, number] = [r0, r1];
        if (rangesEqual(next, defaultRangeRef.current)) {
          if (currentRangeRef.current !== null) callback(null);
          return;
        }
        if (!rangesEqual(currentRangeRef.current, next)) {
          callback(next);
        }
        return;
      }

      const arr = raw["xaxis.range"];
      if (
        Array.isArray(arr) &&
        arr.length === 2 &&
        typeof arr[0] === "number" &&
        typeof arr[1] === "number"
      ) {
        const next: [number, number] = [arr[0], arr[1]];
        if (rangesEqual(next, defaultRangeRef.current)) {
          if (currentRangeRef.current !== null) callback(null);
          return;
        }
        if (!rangesEqual(currentRangeRef.current, next)) {
          callback(next);
        }
      }
    };

    const handleDoubleClick = () => {
      const callback = onXRangeChangeRef.current;
      if (currentRangeRef.current !== null && callback) {
        callback(null);
      } else {
        restoreDefaultRange(el);
      }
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
          el.on("plotly_relayout", handleRelayout);
          el.on("plotly_doubleclick", handleDoubleClick);
          listenerBoundRef.current = true;
        }
        // Re-apply active zoom range without clobbering Plotly's _rangeInitial
        const active = currentRangeRef.current;
        if (active) {
          programmaticCountRef.current += 1;
          return Plotly.relayout(el, {
            "xaxis.range": [active[0], active[1]],
            "xaxis.autorange": false,
          }).finally(() => {
            programmaticCountRef.current = Math.max(
              0,
              programmaticCountRef.current - 1
            );
          });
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

  // Effect 2: Synchronize xRange changes via lightweight Plotly.relayout
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !hasRenderedRef.current) return;

    const target = xRange ?? defaultXRange;
    programmaticCountRef.current += 1;
    void Plotly.relayout(el, {
      "xaxis.range": [target[0], target[1]],
      "xaxis.autorange": false,
    }).finally(() => {
      programmaticCountRef.current = Math.max(
        0,
        programmaticCountRef.current - 1
      );
    });
  }, [xRange, defaultXRange]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const resizeObserver = new ResizeObserver(() => {
      if (el.offsetWidth > 0) {
        void Plotly.Plots.resize(el);
      }
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      el.removeAllListeners?.("plotly_relayout");
      el.removeAllListeners?.("plotly_doubleclick");
      listenerBoundRef.current = false;
      hasRenderedRef.current = false;
      Plotly.purge(el);
    };
  }, []);

  return <div ref={containerRef} className={className ?? "plotly-host"} />;
}
