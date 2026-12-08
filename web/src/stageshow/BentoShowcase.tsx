import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AudioLines, GitCompareArrows, Layers, SlidersHorizontal } from "lucide-react";
import {
  Badge,
  Bar,
  Chart,
  Connector,
  Meter,
  Stage,
  States,
  Stream,
  Text,
  Window,
  useReducedMotion,
  type Act,
  type Layout,
} from "./kit";
import { useTheme } from "../lib/theme";
import "./bandsync-look.css";
import "./BentoShowcase.css";

// BandSync AI Feature Bento Grid (following stageshow references/bento.md):
//   Tile         Span   Kind       The one thing
//   1. Separate  2 x 1  Hero UI    Window separating raw dt into trend + delta
//   2. Hop       1 x 1  Stat       5.8ms precision on dark editorial tile
//   3. Feedback  1 x 1  Component  Korean reference feedback streaming via Stream
//   4. Takes     1 x 1  Component  3-take MAE improvement bars settling in place
//   5. Align     1 x 1  Diagram    Subseq DTW -> Onset 1:1 -> LIS Connector flow

const STEP = 110;
const LEAD = 420;

type Beat = { on: boolean };
const before: Beat = { on: false };
const after: Beat = { on: true };
const beat = (i: number) => async (a: Act<Beat>) => {
  await a.wait(LEAD + i * STEP);
  await a.set({ on: true });
};

function usePictureWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(340);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () =>
      setWidth(Math.max(1, Math.round(node.getBoundingClientRect().width)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

function useInView<T extends Element>(delay: number) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let timer = 0;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        io.disconnect();
        timer = window.setTimeout(() => setSeen(true), delay);
      },
      { threshold: 0.35 }
    );
    io.observe(el);
    return () => {
      io.disconnect();
      window.clearTimeout(timer);
    };
  }, [delay]);
  return [ref, seen] as const;
}

function Tile({
  area,
  title,
  children,
  picture,
  dark,
}: {
  area: string;
  title: ReactNode;
  children?: ReactNode;
  picture?: ReactNode;
  dark?: boolean;
}) {
  return (
    <section
      className={`bsb-tile bsb-tile--${area}`}
      data-dark={dark || undefined}
      data-crop
    >
      {title ? (
        <p className="bsb-copy">
          {title} {children}
        </p>
      ) : (
        children
      )}
      {picture}
    </section>
  );
}

/* ---------------- Tile 1: Separation (Hero UI, only Window) ---------------- */

const RAW_DT = [12, 22, 34, 52, 46, 62, 74, 78, 86];
const TREND_LINE = [11, 20, 32, 43, 52, 60, 68, 76, 84];

function SeparationScene({ on, layout }: { on: boolean; layout: Layout }) {
  const wide = layout === "wide";
  const chartW = wide ? 460 : 256;
  return (
    <Window
      title="신호 분리 · odd 이동 중앙값"
      className={`bsb-window ${wide ? "" : "bsb-window--compact"}`}
      body={{ "data-crop": "" }}
    >
      <div className="bsb-sep-body">
        <div className="bsb-sep-row">
          <div className="bsb-sep-meta">
            <Text className="bsb-sep-name">원시 시차 dt(t)</Text>
            <States
              value={on ? "split" : "raw"}
              align="start"
              states={{
                raw: <Badge className="bsb-sep-badge">혼합 상태</Badge>,
                split: (
                  <Badge tone="warning" className="bsb-sep-badge">
                    템포 추세 추출
                  </Badge>
                ),
              }}
            />
          </div>
          <div className="bsb-sep-plot">
            <Chart
              data={on ? TREND_LINE : RAW_DT}
              width={chartW}
              height={54}
              max={96}
              animateIn={false}
              area={false}
              dot={false}
              className="bsb-sep-chart"
            />
          </div>
        </div>

        <div className="bsb-sep-divider" aria-hidden />

        <div className="bsb-sep-row">
          <div className="bsb-sep-meta">
            <Text className="bsb-sep-name">순수 박자 편차 δ = dt − trend</Text>
            <Badge tone={on ? "danger" : "neutral"} className="bsb-sep-badge">
              {on ? "±50ms 기준선 적용" : "대기"}
            </Badge>
          </div>
          <div className="bsb-delta-strip" data-on={on || undefined}>
            <span className="bsb-delta-zero" aria-hidden />
            {[
              [8, 46, false],
              [21, 52, false],
              [35, 16, true],
              [49, 76, false],
              [63, 44, false],
              [76, 14, true],
              [89, 48, false],
            ].map(([x, y, hi], idx) => (
              <span
                key={idx}
                className="bsb-delta-dot"
                data-hi={hi || undefined}
                style={{
                  left: `${x}%`,
                  top: on ? `${y}%` : "50%",
                  transitionDelay: `${idx * 45}ms`,
                }}
              />
            ))}
          </div>
        </div>
      </div>
    </Window>
  );
}

function SeparationTile() {
  const { theme } = useTheme();
  const [picture, width] = usePictureWidth();
  const isWide = width >= 540;
  return (
    <Tile
      area="hero"
      title={<b>템포와 타이밍의 완전한 분리.</b>}
      picture={
        <div ref={picture} className="bsb-picture bsb-picture--hero">
          <Stage<Beat>
            width={width}
            height={isWide ? 248 : 264}
            theme={theme}
            initial={before}
            poster={after}
            play="once"
            script={beat(0)}
            className="look-bandsync bsb-stage"
          >
            {(s) => (
              <SeparationScene on={s.on} layout={isWide ? "wide" : "compact"} />
            )}
          </Stage>
        </div>
      }
    >
      4마디 선형회귀와 odd 이동 중앙값으로 전체 속도 처짐과 개별 박자 흔들림을
      수학적으로 갈라냅니다.
    </Tile>
  );
}

/* ---------------- Tile 2: Stat (Dark Editorial Tile) ---------------- */

function PrecisionStatTile() {
  const reduced = useReducedMotion();
  const [ref, seen] = useInView<HTMLDivElement>(LEAD + STEP);
  const settled = seen || reduced;
  return (
    <Tile area="stat" dark title={null}>
      <div ref={ref} className="bsb-stat" data-on={settled || undefined}>
        <span className="bsb-stat-lead">Onset 정밀 매칭 해상도</span>
        <span className="bsb-stat-number">
          5.8<span className="bsb-stat-unit">ms</span>
        </span>
        <span className="bsb-stat-label">
          DTW 대략 정렬(46ms) 후 onset_hop=128 고해상도 1:1 매칭으로 정밀
          검출합니다.
        </span>
      </div>
    </Tile>
  );
}

/* ---------------- Tile 3: AI Reference Feedback (Stream) ---------------- */

const FEEDBACK_TEXT =
  "3–6마디에서 전체 템포가 −6.5% 느려졌고 개별 박자 오차(MAE 54ms)도 함께 커졌습니다. 메트로놈 90% 속도로 3–4마디 전환부를 분리 연습해 보세요.";
const FEEDBACK_WORDS = FEEDBACK_TEXT.split(" ").length;

type StreamState = { words: number; ready: boolean };
const streamInit: StreamState = { words: 0, ready: false };
const streamPoster: StreamState = { words: FEEDBACK_WORDS, ready: true };

async function streamScript(a: Act<StreamState>) {
  await a.wait(LEAD + STEP * 2);
  for (let i = 1; i <= FEEDBACK_WORDS; i++) {
    a.put({ words: i });
    await a.wait(48);
  }
  await a.wait(180);
  await a.set({ ready: true });
}

function FeedbackTile() {
  const { theme } = useTheme();
  const [picture, width] = usePictureWidth();
  return (
    <Tile
      area="feedback"
      title={<b>점수 없는 참고 피드백.</b>}
      picture={
        <div ref={picture} className="bsb-picture bsb-picture--aligned">
          <Stage<StreamState>
            width={width}
            height={190}
            theme={theme}
            initial={streamInit}
            poster={streamPoster}
            play="once"
            script={streamScript}
            className="look-bandsync bsb-stage"
          >
            {(s) => (
              <div className="bsb-fb-card">
                <div className="bsb-fb-head">
                  <AudioLines
                    size={13}
                    strokeWidth={1.6}
                    absoluteStrokeWidth
                    aria-hidden
                  />
                  <Text className="bsb-fb-title">구간별 해석 요약</Text>
                  <Badge className="bsb-fb-tag">전체 믹스 참고</Badge>
                </div>
                <div className="bsb-fb-body">
                  <Stream
                    className="bsb-fb-stream"
                    text={FEEDBACK_TEXT}
                    count={s.words}
                  />
                </div>
                <div className="bsb-fb-foot" data-on={s.ready || undefined}>
                  <Bar w={56} h={5} tone={2} />
                  <Bar w={72} h={5} tone={1} />
                </div>
              </div>
            )}
          </Stage>
        </div>
      }
    >
      입력 수치에 근거해 템포 문제와 박자 문제를 한국어로 구분해 설명합니다.
    </Tile>
  );
}

/* ---------------- Tile 4: Multi-take Comparison (Component) ---------------- */

function TakesTile() {
  const { theme } = useTheme();
  const [picture, width] = usePictureWidth();
  return (
    <Tile
      area="takes"
      title={<b>반복 테이크 개선 추적.</b>}
      picture={
        <div ref={picture} className="bsb-picture bsb-picture--aligned">
          <Stage<Beat>
            width={width}
            height={190}
            theme={theme}
            initial={before}
            poster={after}
            play="once"
            script={beat(3)}
            className="look-bandsync bsb-stage"
          >
            {(s) => (
              <div className="bsb-takes-card">
                <div className="bsb-takes-head">
                  <GitCompareArrows
                    size={13}
                    strokeWidth={1.6}
                    absoluteStrokeWidth
                    aria-hidden
                  />
                  <Text className="bsb-takes-title">평균 박자 오차 (MAE)</Text>
                  <span
                    className="bsb-takes-delta"
                    data-on={s.on || undefined}
                  >
                    −50%
                  </span>
                </div>

                <div className="bsb-takes-list">
                  <div className="bsb-take-row">
                    <span className="bsb-take-name">Take 1</span>
                    <Meter value={0.86} tone="ink" className="bsb-take-meter" />
                    <span className="bsb-take-val">28.4ms</span>
                  </div>
                  <div className="bsb-take-row">
                    <span className="bsb-take-name">Take 2</span>
                    <Meter value={0.62} tone="ink" className="bsb-take-meter" />
                    <span className="bsb-take-val">20.1ms</span>
                  </div>
                  <div className="bsb-take-row" data-best={s.on || undefined}>
                    <span className="bsb-take-name">Take 3</span>
                    <Meter
                      value={s.on ? 0.42 : 0.72}
                      tone={s.on ? "accent" : "ink"}
                      className="bsb-take-meter"
                    />
                    <span className="bsb-take-val">
                      {s.on ? "14.2ms" : "24.0ms"}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </Stage>
        </div>
      }
    >
      같은 원곡 기준 여러 합주 녹음의 MAE·템포 변화를 한눈에 비교합니다.
    </Tile>
  );
}

/* ---------------- Tile 5: Alignment Pipeline (Diagram) ---------------- */

function PipelineTile() {
  const { theme } = useTheme();
  const [picture, width] = usePictureWidth();
  const stageW = Math.max(260, width);
  return (
    <Tile
      area="pipeline"
      title={<b>카운트인 자동 정렬.</b>}
      picture={
        <div ref={picture} className="bsb-picture bsb-picture--aligned">
          <Stage<Beat>
            width={stageW}
            height={190}
            theme={theme}
            initial={before}
            poster={after}
            play="once"
            script={beat(4)}
            className="look-bandsync bsb-stage"
          >
            {(s, rect) => {
              const n1 = rect("p-dtw");
              const n2 = rect("p-match");
              const n3 = rect("p-lis");
              return (
                <div className="bsb-pipe">
                  <div className="bsb-node" data-target="p-dtw">
                    <Layers
                      size={13}
                      strokeWidth={1.6}
                      absoluteStrokeWidth
                      aria-hidden
                    />
                    <div className="bsb-node-text">
                      <Text className="bsb-node-k">Subseq DTW</Text>
                      <span className="bsb-node-v">Chroma + Onset (46ms)</span>
                    </div>
                  </div>

                  <div
                    className="bsb-node"
                    data-target="p-match"
                    data-lit={s.on || undefined}
                  >
                    <SlidersHorizontal
                      size={13}
                      strokeWidth={1.6}
                      absoluteStrokeWidth
                      aria-hidden
                    />
                    <div className="bsb-node-text">
                      <Text className="bsb-node-k">±70ms 1:1 매칭</Text>
                      <span className="bsb-node-v">탐욕 배정 + LIS 단조화</span>
                    </div>
                  </div>

                  <div
                    className="bsb-node bsb-node--out"
                    data-target="p-lis"
                    data-lit={s.on || undefined}
                  >
                    <Text className="bsb-node-k">구간 지표 &amp; 플래그</Text>
                    <Badge className="bsb-node-badge">JSON</Badge>
                  </div>

                  {n1.width > 0 && n2.width > 0 && (
                    <Connector
                      from={{ x: n1.x + 22, y: n1.y + n1.height }}
                      to={{ x: n2.x + 22, y: n2.y }}
                      route="straight"
                      show={s.on}
                      dots="end"
                    />
                  )}
                  {n2.width > 0 && n3.width > 0 && (
                    <Connector
                      from={{ x: n2.x + 22, y: n2.y + n2.height }}
                      to={{ x: n3.x + 22, y: n3.y }}
                      route="straight"
                      show={s.on}
                      dots="end"
                    />
                  )}
                </div>
              );
            }}
          </Stage>
        </div>
      }
    >
      스틱 카운트나 앞 무음이 있어도 Subsequence DTW가 합주 시작점을 찾아냅니다.
    </Tile>
  );
}

export function BentoShowcase() {
  return (
    <div className="bsb-root" aria-label="BandSync AI 핵심 기능 요약">
      <div className="bsb-grid">
        <SeparationTile />
        <PrecisionStatTile />
        <FeedbackTile />
        <TakesTile />
        <PipelineTile />
      </div>
    </div>
  );
}
