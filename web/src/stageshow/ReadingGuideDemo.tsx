import { useRef } from "react";
import { Chart, Roll, Stage, chartPoints, type Act } from "./kit";
import { useTheme } from "../lib/theme";
import "./bandsync-look.css";
import "./ReadingGuideDemo.css";

// Interactive 10-second visual reading guide (modeled on stageshow chart-scrub):
// Pointer runs one smooth stroke across bars 1-8 while the two headlines
// simultaneously read out Tempo Deviation (%) and pure Timing Deviation delta (ms),
// demonstrating why a slow section can still have tight beats (or vice versa).

type S = { idx: number | null; x: number | null };

interface BarSample {
  bar: string;
  tempoPct: number;
  deltaMs: number;
  /** Positive plot coordinate for Chart (50 = 0%, lower = slower) */
  plotY: number;
}

const SAMPLES: BarSample[] = [
  { bar: "1마디", tempoPct: -1.8, deltaMs: 2, plotY: 46 },
  { bar: "2마디", tempoPct: -2.4, deltaMs: 8, plotY: 43 },
  { bar: "3마디", tempoPct: -4.2, deltaMs: 57, plotY: 34 },
  { bar: "4마디", tempoPct: -6.5, deltaMs: -45, plotY: 22 },
  { bar: "5마디", tempoPct: -5.8, deltaMs: 8, plotY: 26 },
  { bar: "6마디", tempoPct: -6.1, deltaMs: 62, plotY: 24 },
  { bar: "7마디", tempoPct: -3.4, deltaMs: -7, plotY: 38 },
  { bar: "8마디", tempoPct: -2.1, deltaMs: 6, plotY: 45 },
];

const CURVE = SAMPLES.map((s) => s.plotY);
const W = { wide: 556, compact: 298 };
const H = 96;

function fmtPct(v: number): string {
  return `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
}

function fmtMs(v: number): string {
  return `${v > 0 ? "+" : ""}${Math.round(v)}ms`;
}

async function script(a: Act<S>) {
  await a.wait(750);
  const box = a.rect("guide-plot");
  const pts = chartPoints({
    data: CURVE,
    width: box.width,
    height: H,
    max: 60,
    dot: false,
  });
  const at = (i: number) => ({
    x: box.x + pts[i]!.x,
    y: box.y + pts[i]!.y + 12,
  });

  // Land on Bar 2 first
  a.mark("enter");
  await a.move(at(1), { duration: 620 });
  a.put({ idx: 1, x: pts[1]!.x });
  await a.wait(650);

  // Single smooth scrub across bars 2 -> 6 (peak divergence)
  a.mark("scrub");
  await a.move(at(5), {
    duration: 1800,
    path: (e, from, to) => ({
      x: from.x + (to.x - from.x) * e,
      y: from.y + (to.y - from.y) * e,
    }),
    onMove: (pt) => {
      const x = Math.max(0, Math.min(box.width, pt.x - box.x));
      let near = 0;
      for (let i = 1; i < pts.length; i++) {
        if (Math.abs(pts[i]!.x - x) < Math.abs(pts[near]!.x - x)) near = i;
      }
      a.put({ idx: near, x });
    },
  });

  // Hold on Bar 6 so viewer sees Tempo -6.1% & Delta +62ms clearly
  await a.wait(2100);

  // Leave plot -> return cleanly to whole-song summary
  a.mark("leave");
  let left = false;
  await a.move(
    { x: box.x + box.width + 24, y: box.y + box.height + 28 },
    {
      duration: 580,
      onMove: (pt) => {
        if (!left && (pt.x > box.x + box.width || pt.y > box.y + box.height)) {
          left = true;
          a.put({ idx: null });
        }
      },
    }
  );
  await a.wait(1350);
}

function yOnPath(path: SVGPathElement | null | undefined, x: number) {
  if (!path) return null;
  let lo = 0;
  let hi = path.getTotalLength();
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (path.getPointAtLength(mid).x < x) lo = mid;
    else hi = mid;
  }
  return path.getPointAtLength(hi).y;
}

export function ReadingGuideDemo() {
  const plotRef = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();

  return (
    <Stage<S>
      width={620}
      height={244}
      compact={{ below: 540, width: 342, height: 266 }}
      theme={theme}
      initial={{ idx: null, x: null }}
      poster={{ idx: 5, x: null }}
      script={script}
      cursor={{
        at: {
          wide: { x: 560, y: 214 },
          compact: { x: 300, y: 236 },
        },
      }}
      className="look-bandsync bsrg"
    >
      {(s, _rect, layout) => {
        const w = layout === "compact" ? W.compact : W.wide;
        const pts = chartPoints({
          data: CURVE,
          width: w,
          height: H,
          max: 60,
          dot: false,
        });
        const active = s.idx !== null ? SAMPLES[s.idx]! : null;
        const hx = s.x ?? (s.idx === null ? null : pts[s.idx]!.x);
        const hy =
          hx === null
            ? null
            : (yOnPath(
                plotRef.current?.querySelector<SVGPathElement>(
                  ".ss-chart__line"
                ),
                hx
              ) ?? pts[s.idx ?? 0]!.y);
        const on = s.idx !== null && hx !== null && hy !== null;

        const isTempoWarn = active !== null && Math.abs(active.tempoPct) > 5;
        const isDeltaDanger = active !== null && Math.abs(active.deltaMs) > 50;

        return (
          <div className="bsrg-card">
            <div className="bsrg-head">
              <div className="bsrg-readout">
                <span className="bsrg-k">
                  <Roll variant="fade">
                    {active ? `${active.bar} · 템포 흐름` : "전체 평균 템포"}
                  </Roll>
                </span>
                <span
                  className="bsrg-v"
                  data-warn={isTempoWarn || undefined}
                >
                  <Roll stagger={22}>
                    {active ? fmtPct(active.tempoPct) : "-4.8%"}
                  </Roll>
                </span>
              </div>

              <div className="bsrg-readout bsrg-readout--right">
                <span className="bsrg-k">
                  <Roll variant="fade">
                    {active ? `${active.bar} · 박자 편차 δ` : "평균 박자 오차"}
                  </Roll>
                </span>
                <span
                  className="bsrg-v"
                  data-danger={isDeltaDanger || undefined}
                >
                  <Roll align="end" stagger={22}>
                    {active ? fmtMs(active.deltaMs) : "18.4ms"}
                  </Roll>
                </span>
              </div>
            </div>

            <div
              ref={plotRef}
              className="bsrg-plot"
              data-target="guide-plot"
              data-cursor="crosshair"
              style={{ width: w, height: H }}
            >
              <span className="bsrg-limit bsrg-limit-zero" aria-hidden />
              <span className="bsrg-limit bsrg-limit-warn" aria-hidden />
              <Chart
                data={CURVE}
                width={w}
                height={H}
                max={60}
                animateIn={false}
                area={false}
                dot={false}
                className="bsrg-chart"
              />
              {/* Discrete delta markers along each bar */}
              {SAMPLES.map((sample, i) => {
                const pt = pts[i]!;
                const deltaY = Math.max(
                  8,
                  Math.min(H - 8, H / 2 - (sample.deltaMs / 75) * (H / 2 - 10))
                );
                const over = Math.abs(sample.deltaMs) > 50;
                const focused = s.idx === i;
                return (
                  <span
                    key={sample.bar}
                    className="bsrg-delta-dot"
                    data-over={over || undefined}
                    data-focused={focused || undefined}
                    style={{ left: pt.x, top: deltaY }}
                  />
                );
              })}

              <span
                className="bsrg-hair"
                data-on={on || undefined}
                style={hx !== null ? { left: hx } : undefined}
              />
              <span
                className="bsrg-dot"
                data-on={on || undefined}
                style={
                  hx !== null && hy !== null ? { left: hx, top: hy } : undefined
                }
              />
            </div>

            <div className="bsrg-axis" style={{ width: w }}>
              <span>1마디 (안정)</span>
              <span>3–6마디 (처짐 + 박자 밀림)</span>
              <span>8마디</span>
            </div>
          </div>
        );
      }}
    </Stage>
  );
}
