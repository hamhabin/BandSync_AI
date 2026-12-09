import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import "./AudioComparePlayer.css";

/** 한쪽 음원에서의 재생 구간 (초) */
export interface TimeRange {
  startSec: number;
  endSec: number;
}

/** 기준 음원과 내 합주는 같은 마디라도 시간이 다르므로 범위를 따로 받는다 */
export interface CompareRange {
  ref: TimeRange;
  perf: TimeRange;
}

export interface AudioComparePlayerProps {
  refUrl: string;
  perfUrl: string;
  /** 마디 클릭 시 전달되는 구간. 값이 바뀌면 해당 구간으로 이동해 자동 재생 */
  activeRange?: CompareRange;
  /** 플레이어에 표시할 구간 이름 (예: "49–52마디") */
  label?: string;
  onClose: () => void;
}

type Mode = "ref" | "perf" | "both";
type Side = "ref" | "perf";

const MODE_LABEL: Record<Mode, string> = {
  ref: "원곡",
  perf: "내 합주",
  both: "동시 재생",
};

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export default function AudioComparePlayer({
  refUrl,
  perfUrl,
  activeRange,
  label,
  onClose,
}: AudioComparePlayerProps) {
  const refAudio = useRef<HTMLAudioElement>(null);
  const perfAudio = useRef<HTMLAudioElement>(null);
  const rafId = useRef<number | null>(null);

  const [mode, setMode] = useState<Mode>("ref");
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [progress, setProgress] = useState(0); // 0~1, 구간 안에서의 위치
  const [durations, setDurations] = useState({ ref: 0, perf: 0 });
  const [error, setError] = useState<string | null>(null);

  // rAF 콜백에서 최신 값을 읽기 위한 ref
  const modeRef = useRef(mode);
  const loopRef = useRef(loop);
  modeRef.current = mode;
  loopRef.current = loop;

  const audioOf = (side: Side) => (side === "ref" ? refAudio.current : perfAudio.current);

  /** 구간이 없으면 음원 전체를 구간으로 본다 */
  const rangeOf = useCallback(
    (side: Side): TimeRange => {
      if (activeRange) return activeRange[side];
      return { startSec: 0, endSec: durations[side] || 0 };
    },
    [activeRange, durations],
  );
  const rangeOfRef = useRef(rangeOf);
  rangeOfRef.current = rangeOf;

  /** 진행 위치를 기준으로 삼을 쪽: 동시 재생이면 원곡 */
  const masterSide = (m: Mode): Side => (m === "perf" ? "perf" : "ref");

  const sidesFor = (m: Mode): Side[] => (m === "both" ? ["ref", "perf"] : [m]);

  const seekSide = (side: Side, frac: number) => {
    const a = audioOf(side);
    if (!a) return;
    const r = rangeOfRef.current(side);
    a.currentTime = r.startSec + clamp(frac, 0, 1) * Math.max(0, r.endSec - r.startSec);
  };

  const stopLoop = () => {
    if (rafId.current !== null) cancelAnimationFrame(rafId.current);
    rafId.current = null;
  };

  const pauseAll = useCallback(() => {
    refAudio.current?.pause();
    perfAudio.current?.pause();
    stopLoop();
    setPlaying(false);
  }, []);

  /** 재생 중 매 프레임: 진행 표시 갱신 + 구간 끝 처리 */
  const tick = () => {
    const m = modeRef.current;
    const master = audioOf(masterSide(m));
    if (!master) return;
    const r = rangeOfRef.current(masterSide(m));
    const len = r.endSec - r.startSec;
    const frac = len > 0 ? (master.currentTime - r.startSec) / len : 0;
    setProgress(clamp(frac, 0, 1));

    // 각 음원은 자기 구간 끝에서 멈춘다 (템포가 달라 끝나는 시점이 다를 수 있음)
    let allDone = true;
    for (const side of sidesFor(m)) {
      const a = audioOf(side);
      if (!a) continue;
      const sr = rangeOfRef.current(side);
      if (a.currentTime >= sr.endSec - 0.01 || a.ended) {
        a.pause();
      } else {
        allDone = false;
      }
    }

    if (allDone) {
      if (loopRef.current) {
        void startPlayback(m, 0);
        return;
      }
      pauseAll();
      setProgress(1);
      return;
    }
    rafId.current = requestAnimationFrame(tick);
  };

  /** 지정 모드로 frac 위치부터 재생 */
  const startPlayback = async (m: Mode, frac: number) => {
    stopLoop();
    // 재생하지 않을 쪽은 멈춤
    for (const side of ["ref", "perf"] as Side[]) {
      if (!sidesFor(m).includes(side)) audioOf(side)?.pause();
    }
    for (const side of sidesFor(m)) seekSide(side, frac);
    try {
      await Promise.all(sidesFor(m).map((side) => audioOf(side)?.play()));
      setError(null);
      setPlaying(true);
      rafId.current = requestAnimationFrame(tick);
    } catch {
      // Safari 자동재생 정책 등으로 막힌 경우
      pauseAll();
      setError("브라우저가 자동 재생을 막았습니다. ▶ 버튼을 눌러 주세요.");
    }
  };

  const togglePlay = () => {
    if (playing) {
      pauseAll();
      return;
    }
    void startPlayback(mode, progress >= 0.999 ? 0 : progress);
  };

  /** 모드 전환: 재생 중이면 구간 안의 같은 비율 위치에서 이어서 재생 */
  const changeMode = (next: Mode) => {
    if (next === mode) return;
    setMode(next);
    modeRef.current = next;
    if (playing) void startPlayback(next, progress);
  };

  /** 진행 바 클릭으로 이동 */
  const onSeek = (e: MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    setProgress(frac);
    if (playing) void startPlayback(mode, frac);
    else for (const side of sidesFor(mode)) seekSide(side, frac);
  };

  // 마디 클릭으로 구간이 바뀌면 처음부터 자동 재생
  const rangeKey = activeRange
    ? `${activeRange.ref.startSec}-${activeRange.ref.endSec}-${activeRange.perf.startSec}-${activeRange.perf.endSec}`
    : "full";
  useEffect(() => {
    setProgress(0);
    if (activeRange) void startPlayback(modeRef.current, 0);
    else pauseAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey]);

  // 음원이 바뀌면 정지
  useEffect(() => {
    pauseAll();
    setProgress(0);
  }, [refUrl, perfUrl, pauseAll]);

  // 언마운트 시 정리 (Object URL 해제는 URL을 만든 쪽 책임)
  useEffect(() => () => pauseAll(), [pauseAll]);

  const masterRange = rangeOf(masterSide(mode));
  const masterLen = Math.max(0, masterRange.endSec - masterRange.startSec);
  const refR = rangeOf("ref");
  const perfR = rangeOf("perf");

  return (
    <div className="acp" role="region" aria-label="비교 오디오 플레이어">
      <audio
        ref={refAudio}
        src={refUrl}
        preload="auto"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          setDurations((p) => ({ ...p, ref: d }));
        }}
        onError={() => setError("원곡 음원을 불러오지 못했습니다.")}
      />
      <audio
        ref={perfAudio}
        src={perfUrl}
        preload="auto"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          setDurations((p) => ({ ...p, perf: d }));
        }}
        onError={() => setError("내 합주 음원을 불러오지 못했습니다.")}
      />

      <button
        type="button"
        className="acp-play"
        onClick={togglePlay}
        aria-label={playing ? "일시정지" : "재생"}
      >
        {playing ? "❚❚" : "▶"}
      </button>

      <div className="acp-main">
        <div className="acp-top">
          <span className="acp-label">{label ?? (activeRange ? "선택 구간" : "전체 음원")}</span>
          <span className="acp-ranges">
            원곡 {fmt(refR.startSec)}–{fmt(refR.endSec)} · 내 합주 {fmt(perfR.startSec)}–
            {fmt(perfR.endSec)}
          </span>
        </div>

        <div
          className="acp-bar"
          onClick={onSeek}
          role="slider"
          aria-label="재생 위치"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          tabIndex={0}
        >
          <div className="acp-bar-fill" style={{ width: `${progress * 100}%` }} />
        </div>

        <div className="acp-bottom">
          <span className="acp-time">
            {fmt(progress * masterLen)} / {fmt(masterLen)}
          </span>
          {error && <span className="acp-error">{error}</span>}
        </div>
      </div>

      <div className="acp-modes" role="group" aria-label="재생 대상">
        {(Object.keys(MODE_LABEL) as Mode[]).map((m) => (
          <button
            key={m}
            type="button"
            className={`acp-mode${mode === m ? " is-active" : ""}`}
            onClick={() => changeMode(m)}
            aria-pressed={mode === m}
          >
            {MODE_LABEL[m]}
          </button>
        ))}
      </div>

      <button
        type="button"
        className={`acp-loop${loop ? " is-active" : ""}`}
        onClick={() => setLoop((v) => !v)}
        aria-pressed={loop}
        title="구간 반복"
      >
        ⟲ 반복
      </button>

      <button
        type="button"
        className="acp-close"
        onClick={() => {
          pauseAll();
          onClose();
        }}
        aria-label="플레이어 닫기"
      >
        ✕
      </button>
    </div>
  );
}
