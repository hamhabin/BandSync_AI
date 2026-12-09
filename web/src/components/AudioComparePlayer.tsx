import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { Pause, Play, Repeat, SkipBack, SkipForward, Volume2, VolumeX, X } from "lucide-react";
import { formatClock } from "../lib/analysis";
import {
  barRangeTime,
  buildBarTimeline,
  convertTime,
  findBarIndex,
  type Track,
} from "../lib/playbackRange";
import { getSectionStatus, STATUS_LABEL, type StatusLevel } from "../lib/verdict";
import type { AnalyzeResult } from "../types/analyze";
import "./AudioComparePlayer.css";

/** 마디·구간 클릭 요청. nonce가 바뀔 때마다 그 위치로 이동해 재생한다. */
export interface PlaySeekRequest {
  barStart: number;
  barEnd: number;
  nonce: number;
}

export interface AudioComparePlayerProps {
  /** 대시보드에 표시 중인 결과 (구간 목록과 같은 묶음 sections) */
  result: AnalyzeResult;
  refUrl: string;
  perfUrl: string;
  seekRequest?: PlaySeekRequest | null;
  /**
   * 재생 위치를 기준 음원의 분석 구간 기준 초로 알려 준다 (템포·타이밍 그래프 세로선 동기용).
   * 합주를 재생 중이어도 같은 음악적 위치의 기준 음원 시각으로 변환해 전달한다.
   */
  onPositionChange?: (refAnalysisSec: number) => void;
  onClose: () => void;
}

const TRACK_LABEL: Record<Track, string> = { ref: "원곡", perf: "합주" };
const RATES = [0.5, 0.75, 0.9, 1];
const PEAK_COUNT = 220;
const WARN_STATUSES: StatusLevel[] = ["tempo", "timing", "focus", "check"];

/* ---------- 파형 (Web Audio 디코드, URL별 캐시) ---------- */
const peakCache = new Map<string, Promise<number[]>>();

function loadPeaks(url: string): Promise<number[]> {
  const cached = peakCache.get(url);
  if (cached) return cached;
  const p = (async () => {
    const buf = await (await fetch(url)).arrayBuffer();
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    try {
      const audio = await ctx.decodeAudioData(buf);
      const data = audio.getChannelData(0);
      const step = Math.max(1, Math.floor(data.length / PEAK_COUNT));
      const peaks: number[] = [];
      for (let i = 0; i < PEAK_COUNT; i++) {
        let max = 0;
        const end = Math.min(data.length, (i + 1) * step);
        for (let j = i * step; j < end; j += 16) {
          const v = Math.abs(data[j]);
          if (v > max) max = v;
        }
        peaks.push(max);
      }
      const top = Math.max(...peaks, 1e-6);
      return peaks.map((v) => v / top);
    } finally {
      void ctx.close();
    }
  })();
  p.catch(() => peakCache.delete(url));
  peakCache.set(url, p);
  return p;
}

function usePeaks(url: string): number[] | null {
  const [peaks, setPeaks] = useState<number[] | null>(null);
  useEffect(() => {
    let alive = true;
    setPeaks(null);
    loadPeaks(url)
      .then((p) => alive && setPeaks(p))
      .catch(() => alive && setPeaks(null));
    return () => {
      alive = false;
    };
  }, [url]);
  return peaks;
}

/* ---------- 컴포넌트 ---------- */
export default function AudioComparePlayer({
  result,
  refUrl,
  perfUrl,
  seekRequest,
  onPositionChange,
  onClose,
}: AudioComparePlayerProps) {
  const refAudio = useRef<HTMLAudioElement>(null);
  const perfAudio = useRef<HTMLAudioElement>(null);
  const rafId = useRef<number | null>(null);
  const lastReport = useRef(0);

  const timeline = useMemo(() => buildBarTimeline(result), [result]);
  const totalBars = timeline.bars.length;

  const [track, setTrack] = useState<Track>("ref");
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [durations, setDurations] = useState<Record<Track, number>>({ ref: 0, perf: 0 });
  const [rate, setRate] = useState(1);
  const [volume, setVolume] = useState(1);
  const [loop, setLoop] = useState(false);
  /** 반복 범위(마디 번호). 구간 클릭으로 정해지고, 없으면 반복을 켤 때 현재 마디 */
  const [loopBars, setLoopBars] = useState<[number, number] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const peaks = usePeaks(track === "ref" ? refUrl : perfUrl);

  // rAF 콜백에서 최신 값 읽기용
  const live = useRef({ track, loop, loopBars, timeline, onPositionChange });
  live.current = { track, loop, loopBars, timeline, onPositionChange };

  const audioOf = (t: Track) => (t === "ref" ? refAudio.current : perfAudio.current);

  const reportPosition = (t: Track, sec: number, force = false) => {
    const cb = live.current.onPositionChange;
    if (!cb) return;
    const now = performance.now();
    if (!force && now - lastReport.current < 100) return;
    lastReport.current = now;
    const refSec = convertTime(live.current.timeline, t, "ref", sec);
    cb(refSec - result.meta.ref.range[0]);
  };

  const stopRaf = () => {
    if (rafId.current !== null) cancelAnimationFrame(rafId.current);
    rafId.current = null;
  };

  const pause = useCallback(() => {
    refAudio.current?.pause();
    perfAudio.current?.pause();
    stopRaf();
    setPlaying(false);
  }, []);

  const tick = () => {
    const { track: t, loop: lp, loopBars: lb, timeline: tl } = live.current;
    const a = audioOf(t);
    if (!a) return;
    let cur = a.currentTime;

    if (lp && lb) {
      const range = barRangeTime(tl, t, lb[0], lb[1]);
      if (range && cur >= range[1]) {
        a.currentTime = range[0];
        cur = range[0];
      }
    }
    setTime(cur);
    reportPosition(t, cur);

    if (a.ended) {
      pause();
      return;
    }
    rafId.current = requestAnimationFrame(tick);
  };

  /** 현재 트랙을 sec 위치부터 재생 */
  const playFrom = async (t: Track, sec: number) => {
    stopRaf();
    const other = audioOf(t === "ref" ? "perf" : "ref");
    other?.pause();
    const a = audioOf(t);
    if (!a) return;
    a.currentTime = Math.max(0, sec);
    setTime(a.currentTime);
    try {
      await a.play();
      setError(null);
      setPlaying(true);
      rafId.current = requestAnimationFrame(tick);
    } catch {
      pause();
      setError("브라우저가 자동 재생을 막았습니다. ▶ 버튼을 눌러 주세요.");
    }
  };

  const seek = (sec: number) => {
    const a = audioOf(track);
    if (!a) return;
    if (playing) void playFrom(track, sec);
    else {
      a.currentTime = Math.max(0, sec);
      setTime(a.currentTime);
      reportPosition(track, a.currentTime, true);
    }
  };

  const togglePlay = () => {
    if (playing) pause();
    else {
      const a = audioOf(track);
      const atEnd = a ? a.ended || a.currentTime >= (a.duration || Infinity) - 0.05 : false;
      void playFrom(track, atEnd ? 0 : time);
    }
  };

  /** 원곡 ↔ 합주 전환: 같은 마디 안의 같은 비율 위치 유지 */
  const switchTrack = (next: Track) => {
    if (next === track) return;
    const mapped = convertTime(timeline, track, next, time);
    setTrack(next);
    live.current.track = next;
    if (playing) void playFrom(next, mapped);
    else {
      audioOf(track)?.pause();
      const a = audioOf(next);
      if (a) a.currentTime = mapped;
      setTime(mapped);
    }
  };

  const barIndex = findBarIndex(timeline, track, time);

  /** 이전·다음 마디 */
  const stepBar = (dir: -1 | 1) => {
    if (totalBars === 0) return;
    const bars = timeline.bars;
    let target: number;
    if (barIndex < 0) {
      target = time < bars[0][track][0] ? 0 : bars.length - 1;
      if (dir === -1 && time >= bars[bars.length - 1][track][1]) target = bars.length - 1;
    } else if (dir === -1) {
      // 마디 시작에서 0.5초 넘게 지났으면 현재 마디 처음으로
      target = time - bars[barIndex][track][0] > 0.5 ? barIndex : Math.max(0, barIndex - 1);
    } else {
      target = Math.min(bars.length - 1, barIndex + 1);
    }
    seek(bars[target][track][0]);
  };

  const toggleLoop = () => {
    if (loop) {
      setLoop(false);
      return;
    }
    if (!loopBars && barIndex >= 0) {
      const b = timeline.bars[barIndex].bar;
      setLoopBars([b, b]);
    }
    setLoop(true);
  };

  // 마디·구간 클릭 → 그 위치부터 재생, 반복 범위로 지정
  useEffect(() => {
    if (!seekRequest) return;
    const start = barRangeTime(timeline, live.current.track, seekRequest.barStart, seekRequest.barEnd);
    if (!start) return;
    setLoopBars([seekRequest.barStart, seekRequest.barEnd]);
    void playFrom(live.current.track, start[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seekRequest?.nonce]);

  // 속도(음정 유지)·볼륨을 두 음원에 함께 적용
  useEffect(() => {
    for (const a of [refAudio.current, perfAudio.current]) {
      if (!a) continue;
      a.playbackRate = rate;
      a.preservesPitch = true;
      (a as HTMLAudioElement & { webkitPreservesPitch?: boolean }).webkitPreservesPitch = true;
      a.volume = volume;
    }
  }, [rate, volume]);

  // 음원·결과가 바뀌면 정지 후 처음으로
  useEffect(() => {
    pause();
    setTime(0);
    setLoop(false);
    setLoopBars(null);
  }, [refUrl, perfUrl, result, pause]);

  // 본문이 플레이어에 가려지지 않도록 하단 여백
  useEffect(() => {
    document.body.classList.add("acp-open");
    return () => {
      document.body.classList.remove("acp-open");
      pause();
    };
  }, [pause]);

  const duration = durations[track] || 0;
  const pct = (sec: number) => (duration > 0 ? (sec / duration) * 100 : 0);

  // 진행 바 위의 경고 구간 (현재 트랙 시간축)
  const warnZones = useMemo(() => {
    if (duration <= 0) return [];
    return result.sections.flatMap((sec) => {
      const status = getSectionStatus(sec);
      if (!WARN_STATUSES.includes(status)) return [];
      const r = barRangeTime(timeline, track, sec.bar_start, sec.bar_end);
      return r ? [{ key: `${sec.bar_start}-${sec.bar_end}`, status, r }] : [];
    });
  }, [result.sections, timeline, track, duration]);

  const loopRange = loop && loopBars ? barRangeTime(timeline, track, loopBars[0], loopBars[1]) : null;

  const onBarClick = (e: MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    seek(frac * duration);
  };

  const onBarKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      stepBar(-1);
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      stepBar(1);
    }
  };

  const barLabel = barIndex >= 0 ? `${timeline.bars[barIndex].bar}마디` : "–";
  const loopLabel =
    loopBars && loopBars[0] !== loopBars[1]
      ? `${loopBars[0]}–${loopBars[1]}마디 반복`
      : loopBars
        ? `${loopBars[0]}마디 반복`
        : "마디 반복";

  return (
    <div className="acp" role="region" aria-label="비교 오디오 플레이어">
      {(["ref", "perf"] as Track[]).map((t) => (
        <audio
          key={t}
          ref={t === "ref" ? refAudio : perfAudio}
          src={t === "ref" ? refUrl : perfUrl}
          preload="auto"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            setDurations((p) => ({ ...p, [t]: d }));
          }}
          onError={() => setError(`${TRACK_LABEL[t]} 음원을 불러오지 못했습니다.`)}
        />
      ))}

      <div className="acp-transport">
        <button type="button" className="acp-icon" onClick={() => stepBar(-1)} aria-label="이전 마디" title="이전 마디">
          <SkipBack size={18} />
        </button>
        <button
          type="button"
          className="acp-play"
          onClick={togglePlay}
          aria-label={playing ? "일시정지" : "재생"}
        >
          {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" style={{ marginLeft: 2 }} />}
        </button>
        <button type="button" className="acp-icon" onClick={() => stepBar(1)} aria-label="다음 마디" title="다음 마디">
          <SkipForward size={18} />
        </button>
      </div>

      <div className="acp-tracks" role="group" aria-label="재생 음원">
        {(["ref", "perf"] as Track[]).map((t) => (
          <button
            key={t}
            type="button"
            className={`acp-track${track === t ? " is-active" : ""}`}
            onClick={() => switchTrack(t)}
            aria-pressed={track === t}
          >
            {TRACK_LABEL[t]}
          </button>
        ))}
      </div>

      <div className="acp-center">
        <div
          className="acp-progress"
          onClick={onBarClick}
          onKeyDown={onBarKey}
          role="slider"
          tabIndex={0}
          aria-label="재생 위치 (← → 로 마디 이동)"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(time)}
          aria-valuetext={`${barLabel}, ${formatClock(time)}`}
        >
          {warnZones.map((z) => (
            <div
              key={z.key}
              className={`acp-zone acp-zone-${z.status}`}
              style={{ left: `${pct(z.r[0])}%`, width: `${Math.max(0.3, pct(z.r[1] - z.r[0]))}%` }}
              title={`${z.key}마디 · ${STATUS_LABEL[z.status]}`}
            />
          ))}
          {loopRange && (
            <div
              className="acp-loop-zone"
              style={{ left: `${pct(loopRange[0])}%`, width: `${pct(loopRange[1] - loopRange[0])}%` }}
            />
          )}
          <div className="acp-wave" aria-hidden="true">
            {(peaks ?? Array.from({ length: PEAK_COUNT }, () => 0.15)).map((v, i) => (
              <span
                key={i}
                className={(i + 0.5) / PEAK_COUNT <= pct(time) / 100 ? "is-played" : undefined}
                style={{ height: `${Math.max(8, v * 100)}%` }}
              />
            ))}
          </div>
          {timeline.bars.map((b, i) => (
            <span
              key={b.bar}
              className={`acp-tick${i % 4 === 0 ? " is-major" : ""}`}
              style={{ left: `${pct(b[track][0])}%` }}
              aria-hidden="true"
            />
          ))}
          <span className="acp-head" style={{ left: `${pct(time)}%` }} aria-hidden="true" />
        </div>
        {error && <div className="acp-error">{error}</div>}
      </div>

      <div className="acp-readout">
        <span className="acp-bar-count">
          {barLabel} <span className="acp-dim">/ {totalBars}</span>
          {track === "perf" && timeline.perfEstimated && (
            <span className="acp-approx" title="합주 마디 위치는 박자 매칭으로 추정한 값입니다">≈</span>
          )}
        </span>
        <span className="acp-time">
          {formatClock(time)} <span className="acp-dim">/ {formatClock(duration)}</span>
        </span>
      </div>

      <div className="acp-options">
        <button
          type="button"
          className={`acp-chip${loop ? " is-active" : ""}`}
          onClick={toggleLoop}
          aria-pressed={loop}
          title={loopLabel}
        >
          <Repeat size={15} />
          <span className="acp-chip-text">{loop ? loopLabel : "반복"}</span>
        </button>
        <label className="acp-chip acp-rate" title="재생 속도 (음정 유지)">
          <select value={rate} onChange={(e) => setRate(Number(e.target.value))} aria-label="재생 속도">
            {RATES.map((r) => (
              <option key={r} value={r}>
                {r}x
              </option>
            ))}
          </select>
        </label>
        <div className="acp-volume" title="볼륨">
          <button
            type="button"
            className="acp-icon acp-mute"
            onClick={() => setVolume((v) => (v > 0 ? 0 : 1))}
            aria-label={volume > 0 ? "음소거" : "음소거 해제"}
          >
            {volume > 0 ? <Volume2 size={17} /> : <VolumeX size={17} />}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => setVolume(Number(e.target.value))}
            aria-label="볼륨"
          />
        </div>
        <button
          type="button"
          className="acp-icon acp-close"
          onClick={() => {
            pause();
            onClose();
          }}
          aria-label="플레이어 닫기"
        >
          <X size={18} />
        </button>
      </div>
    </div>
  );
}
