import { Activity, ZoomIn } from "lucide-react";
import {
  Badge,
  Bar,
  Button,
  Chart,
  Roll,
  Stage,
  States,
  Text,
  Window,
  type Act,
} from "./kit";
import "./bandsync-look.css";
import "./HeroSyncDemo.css";
import { useTheme } from "../lib/theme";

// BandSync AI Hero Stageshow:
// Corner-bleed dashboard window + left-straddling diagnosis satellite.
// Story: Click problem section "3–6마디" -> Tempo & Timing delta charts
// zoom in sync -> Satellite rolls separated diagnosis -> Reset to full range.

type S = {
  hovered: boolean;
  selected: boolean;
  resetHover: boolean;
};

const initial: S = {
  hovered: false,
  selected: false,
  resetHover: false,
};

// Poster holds the completed payoff frame (never mid-transition).
const poster: S = {
  hovered: false,
  selected: true,
  resetHover: false,
};

// Tempo curve values shifted into positive chart space (50 = 0%, range -10%..+10%).
const TEMPO_FULL = [48, 46, 42, 34, 36, 40, 45, 47, 46];
const TEMPO_ZOOM = [42, 37, 34, 33, 35, 36, 39];

// Pure timing deviation delta (ms) scatter dots: [xPct, yPct, flagged]
const DELTA_FULL: Array<[number, number, boolean]> = [
  [8, 48, false],
  [16, 44, false],
  [25, 55, false],
  [34, 18, true],
  [43, 82, false],
  [52, 46, false],
  [61, 14, true],
  [71, 56, false],
  [81, 45, false],
  [91, 52, false],
];

const DELTA_ZOOM: Array<[number, number, boolean]> = [
  [10, 44, false],
  [24, 17, true],
  [39, 80, false],
  [54, 47, false],
  [68, 14, true],
  [82, 55, false],
  [92, 49, false],
];

const REST = {
  wide: { x: 460, y: 120 },
  compact: { x: 268, y: 92 },
};

async function script(a: Act<S>) {
  await a.wait(1000);

  // Move to section 3-6 row (aim on open middle gap off any text/badges)
  a.mark("hover-section");
  const secBox = a.rect("sec-3-6");
  await a.move(
    { x: secBox.x + secBox.width * 0.48, y: secBox.y + secBox.height * 0.52 },
    { duration: 720 }
  );
  await a.set({ hovered: true });
  await a.wait(380);

  // Click to sync-zoom both charts and update the satellite diagnosis
  a.mark("zoom");
  await a.click();
  await a.set({ selected: true, hovered: false });

  // Park cursor on open space so the viewer reads the zoomed charts & satellite
  await a.move("rest", { duration: 640 });
  await a.wait(2600);

  // Caused reset: click the zoom reset button
  a.mark("reset");
  const resetBox = a.rect("reset-zoom");
  await a.move(
    {
      x: resetBox.x + resetBox.width * 0.82,
      y: resetBox.y + resetBox.height * 0.54,
    },
    { duration: 620 }
  );
  await a.set({ resetHover: true });
  await a.wait(280);
  await a.click();
  await a.set({ selected: false, resetHover: false });

  await a.move("rest", { duration: 560 });
  await a.wait(1300);
}

function TimingScatter({
  zoomed,
  compact,
}: {
  zoomed: boolean;
  compact: boolean;
}) {
  const dots = zoomed ? DELTA_ZOOM : DELTA_FULL;
  return (
    <div className="bsh-scatter" data-zoomed={zoomed || undefined}>
      {/* ±50ms threshold bands */}
      <span className="bsh-band bsh-band--top" aria-hidden />
      <span className="bsh-band bsh-band--bottom" aria-hidden />
      <span className="bsh-zero-line" aria-hidden />
      {!zoomed && <span className="bsh-highlight-zone" aria-hidden />}
      {dots.map(([x, y, flagged], idx) => (
        <span
          key={idx}
          className="bsh-dot"
          data-flagged={flagged || undefined}
          style={{
            left: `${x}%`,
            top: `${y}%`,
            width: compact ? 6 : 7,
            height: compact ? 6 : 7,
          }}
        />
      ))}
    </div>
  );
}

export function HeroSyncDemo() {
  const { theme } = useTheme();
  return (
    <Stage<S>
      width={880}
      height={410}
      compact={{ below: 640, width: 358, height: 424 }}
      theme={theme}
      initial={initial}
      poster={poster}
      script={script}
      cursor={{ at: REST, ripple: true }}
      className="look-bandsync bsh"
    >
      {(s, _rect, layout) => {
        const isCompact = layout === "compact";
        const chartW = isCompact ? 268 : 326;
        const tempoH = isCompact ? 54 : 74;

        const sidebar = isCompact ? undefined : (
          <div className="bsh-sidebar">
            <div className="bsh-side-brand">
              <span className="bsh-vinyl-dot" aria-hidden />
              <Bar w={56} h={6} tone={4} />
            </div>
            <div className="bsh-side-list">
              <div className="bsh-side-item" data-active>
                <Bar w={68} h={5} tone={5} />
                <Bar w={42} h={4} tone={3} />
              </div>
              <div className="bsh-side-item">
                <Bar w={60} h={5} tone={3} />
                <Bar w={36} h={4} tone={2} />
              </div>
              <div className="bsh-side-item">
                <Bar w={64} h={5} tone={3} />
                <Bar w={46} h={4} tone={2} />
              </div>
            </div>
          </div>
        );

        return (
          <>
            <Window
              url="bandsync.local/analyze"
              className="bsh-window"
              sidebar={sidebar}
              sidebarWidth={104}
            >
              <div className="bsh-app">
                {/* Invisible rest anchor on open header space */}
                <span className="bsh-rest" data-target="rest" aria-hidden />

                {/* Top bar inside dashboard */}
                <div className="bsh-topbar">
                  <div className="bsh-file-meta">
                    <Text className="bsh-file-name">take1_sample.wav</Text>
                    <Badge className="bsh-bpm-pill">120 BPM</Badge>
                  </div>
                  <div className="bsh-zoom-ctrl">
                    <Button
                      size="small"
                      variant={s.selected ? "primary" : "ghost"}
                      data-target="reset-zoom"
                      data-cursor="hand"
                      data-hover={s.resetHover || undefined}
                      className="bsh-reset-btn"
                    >
                      {s.selected ? "전체 구간 보기" : "전체 1–8마디"}
                    </Button>
                  </div>
                </div>

                {/* Main workspace: Charts + Problem Section List */}
                <div className="bsh-workspace">
                  <div className="bsh-charts">
                    {/* Chart 1: Tempo Deviation */}
                    <div className="bsh-chart-card">
                      <div className="bsh-chart-head">
                        <Text className="bsh-chart-title">템포 변화 (%)</Text>
                        <div className="bsh-chart-range">
                          <Roll variant="fade">
                            {s.selected ? "3–6마디 확대" : "1–8마디"}
                          </Roll>
                        </div>
                      </div>
                      <div className="bsh-tempo-plot">
                        <span className="bsh-ref-line bsh-ref-zero" aria-hidden />
                        <span className="bsh-ref-line bsh-ref-warn" aria-hidden />
                        <Chart
                          data={s.selected ? TEMPO_ZOOM : TEMPO_FULL}
                          width={chartW}
                          height={tempoH}
                          max={64}
                          animateIn={false}
                          area={false}
                          dot={false}
                          className="bsh-tempo-svg"
                        />
                      </div>
                    </div>

                    {/* Chart 2: Timing Deviation delta (wide layout) */}
                    {!isCompact && (
                      <div className="bsh-chart-card">
                        <div className="bsh-chart-head">
                          <Text className="bsh-chart-title">
                            박자 편차 δ (ms)
                          </Text>
                          <Text className="bsh-chart-limit">±50ms 기준</Text>
                        </div>
                        <TimingScatter zoomed={s.selected} compact={isCompact} />
                      </div>
                    )}
                  </div>

                  {/* Problem Sections Column */}
                  <div className="bsh-sections">
                    <div className="bsh-sec-head">
                      <Text className="bsh-sec-label">문제 구간</Text>
                      <Badge tone="danger" className="bsh-sec-count">
                        2
                      </Badge>
                    </div>

                    {/* Quiet filler row above */}
                    {!isCompact && (
                      <div className="bsh-sec-row bsh-sec-row--filler">
                        <Bar w={52} h={6} tone={3} />
                        <Bar w={76} h={5} tone={2} />
                      </div>
                    )}

                    {/* Primary focal row: 3-6마디 */}
                    <div
                      className="bsh-sec-row"
                      data-target="sec-3-6"
                      data-cursor="hand"
                      data-hover={s.hovered || undefined}
                      data-selected={s.selected || undefined}
                    >
                      <div className="bsh-sec-top">
                        <Text className="bsh-sec-bars">3–6마디</Text>
                        <span className="bsh-sec-flags">
                          <Badge tone="warning" className="bsh-flag">
                            템포
                          </Badge>
                          <Badge tone="danger" className="bsh-flag">
                            박자
                          </Badge>
                        </span>
                      </div>
                      <div className="bsh-sec-nums">
                        <span>-6.5%</span>
                        <span>MAE 54ms</span>
                      </div>
                    </div>

                    {/* Second real row: 4-7마디 */}
                    {!isCompact && (
                      <div className="bsh-sec-row">
                        <div className="bsh-sec-top">
                          <Text className="bsh-sec-bars">4–7마디</Text>
                          <Badge tone="warning" className="bsh-flag">
                            템포
                          </Badge>
                        </div>
                        <div className="bsh-sec-nums">
                          <span>-5.7%</span>
                          <span>매칭 55%</span>
                        </div>
                      </div>
                    )}

                    {/* Trailing filler row bleeding cleanly past bottom */}
                    {!isCompact && (
                      <div className="bsh-sec-row bsh-sec-row--filler">
                        <Bar w={48} h={6} tone={2} />
                        <Bar w={84} h={5} tone={1} />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </Window>

            {/* Satellite card straddling hero's left chrome margin */}
            <div className="bsh-satellite" data-active={s.selected || undefined}>
              <div className="bsh-sat-head">
                {s.selected ? (
                  <ZoomIn
                    size={14}
                    strokeWidth={1.6}
                    absoluteStrokeWidth
                    className="bsh-sat-icon"
                    aria-hidden
                  />
                ) : (
                  <Activity
                    size={14}
                    strokeWidth={1.6}
                    absoluteStrokeWidth
                    className="bsh-sat-icon"
                    aria-hidden
                  />
                )}
                <div className="bsh-sat-title">
                  <Roll variant="fade">
                    {s.selected ? "3–6마디 분리 진단" : "전체 구간 요약"}
                  </Roll>
                </div>
              </div>

              <div className="bsh-sat-metrics">
                <div className="bsh-sat-metric">
                  <span className="bsh-sat-k">템포 편차</span>
                  <span
                    className="bsh-sat-v"
                    data-warn={s.selected || undefined}
                  >
                    <Roll align="end" stagger={22}>
                      {s.selected ? "-6.5%" : "-4.8%"}
                    </Roll>
                  </span>
                </div>
                <div className="bsh-sat-metric">
                  <span className="bsh-sat-k">순수 박자 MAE</span>
                  <span
                    className="bsh-sat-v"
                    data-danger={s.selected || undefined}
                  >
                    <Roll align="end" stagger={22}>
                      {s.selected ? "54.0ms" : "18.4ms"}
                    </Roll>
                  </span>
                </div>
              </div>

              <div className="bsh-sat-foot">
                <States
                  value={s.selected ? "zoomed" : "all"}
                  align="start"
                  states={{
                    all: (
                      <Badge className="bsh-sat-pill">
                        매칭률 88% · 참고 안정
                      </Badge>
                    ),
                    zoomed: (
                      <Badge tone="danger" className="bsh-sat-pill">
                        속도 처짐 + 박자 흔들림
                      </Badge>
                    ),
                  }}
                />
              </div>
            </div>
          </>
        );
      }}
    </Stage>
  );
}
