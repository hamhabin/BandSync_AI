"""Audio feature extraction and reference bar boundary construction (SPEC §5.2 & §5.5)."""

from __future__ import annotations

from dataclasses import dataclass

import librosa
import numpy as np

from engine.config import AnalysisConfig
from engine.schema import BarBoundary


@dataclass(frozen=True)
class TrackFeatures:
    """Extracted onset, DTW frame features, and beat/BPM estimates in analysis-local time (sec)."""

    onset_times: np.ndarray  # shape (N_onsets,), seconds
    onset_env: np.ndarray  # shape (T,), aligned with dtw_hop
    chroma: np.ndarray  # shape (12, T), aligned with dtw_hop
    bpm: float
    beat_times: np.ndarray  # shape (N_beats,), seconds


def extract_features(
    y: np.ndarray,
    config: AnalysisConfig,
    *,
    extract_beats: bool = True,
) -> TrackFeatures:
    """Extract high-res onsets (`onset_hop`), DTW features (`dtw_hop`), and optional beats/BPM."""
    onset_times = librosa.onset.onset_detect(
        y=y,
        sr=config.sr,
        hop_length=config.onset_hop,
        units="time",
    ).astype(np.float64)

    onset_env = librosa.onset.onset_strength(
        y=y,
        sr=config.sr,
        hop_length=config.dtw_hop,
    ).astype(np.float64)

    chroma = librosa.feature.chroma_cqt(
        y=y,
        sr=config.sr,
        hop_length=config.dtw_hop,
    ).astype(np.float64)

    n_frames = min(chroma.shape[1], onset_env.shape[0])
    chroma = chroma[:, :n_frames]
    onset_env = onset_env[:n_frames]

    if extract_beats:
        beat_hop = 512
        tempo_raw, beat_frames = librosa.beat.beat_track(
            y=y,
            sr=config.sr,
            hop_length=beat_hop,
        )
        tempo_arr = np.asarray(tempo_raw, dtype=np.float64).reshape(-1)
        bpm = float(tempo_arr[0]) if tempo_arr.size > 0 and tempo_arr[0] > 0.0 else 120.0
        beat_times = librosa.frames_to_time(
            beat_frames,
            sr=config.sr,
            hop_length=beat_hop,
        ).astype(np.float64)
    else:
        bpm = 120.0
        beat_times = np.array([], dtype=np.float64)

    return TrackFeatures(
        onset_times=np.sort(onset_times),
        onset_env=onset_env,
        chroma=chroma,
        bpm=bpm,
        beat_times=np.sort(beat_times),
    )


def build_bars(
    beat_times: np.ndarray,
    duration_sec: float,
    bpm: float,
    beats_per_bar: int,
) -> list[BarBoundary]:
    """Build 1-indexed bar boundaries on the reference timeline (SPEC §5.5).

    Assumes `beats_per_bar` beats per bar with the first tracked beat as Bar 1 start.
    Falls back cleanly to BPM-derived grid if too few beats were tracked.
    """
    bpb = max(1, int(beats_per_bar))
    dur = max(0.0, float(duration_sec))

    if beat_times.size < 2:
        bar_dur = (60.0 / max(bpm, 30.0)) * bpb
        n_bars = max(1, int(np.ceil(dur / bar_dur)))
        bars: list[BarBoundary] = []
        for idx in range(n_bars):
            start = idx * bar_dur
            end = min(dur, (idx + 1) * bar_dur)
            if end > start:
                bars.append(BarBoundary(bar=idx + 1, ref_start=float(start), ref_end=float(end)))
        return bars

    ibi = float(np.median(np.diff(beat_times)))
    bars = []
    bar_idx = 1
    i = 0
    n_beats = int(beat_times.size)

    while i < n_beats:
        start = float(beat_times[i])
        next_i = i + bpb
        if next_i < n_beats:
            end = float(beat_times[next_i])
        else:
            # Estimate final bar end using median inter-beat interval, clamped to track duration
            remaining_beats = n_beats - i
            if remaining_beats < 2 and bars:
                # Tiny trailing beat after last full bar: extend by at most 1 beat (avoid tail skew)
                last = bars[-1]
                est_tail = min(dur, float(beat_times[i]) + ibi)
                bars[-1] = BarBoundary(
                    bar=last.bar,
                    ref_start=last.ref_start,
                    ref_end=max(last.ref_end, est_tail),
                )
                break
            est_end = start + bpb * ibi
            end = min(dur, est_end) if dur > start else est_end

        if end > start:
            bars.append(BarBoundary(bar=bar_idx, ref_start=start, ref_end=float(end)))
            bar_idx += 1
        i = next_i

    if not bars:
        bars.append(BarBoundary(bar=1, ref_start=0.0, ref_end=max(dur, 1e-3)))
    return bars


def assign_bar_number(t_ref: float, bars: list[BarBoundary]) -> int:
    """Return 1-indexed bar number for a reference timestamp `t_ref`."""
    if not bars:
        return 1
    if t_ref <= bars[0].ref_start:
        return bars[0].bar
    for b in bars:
        if b.ref_start <= t_ref < b.ref_end:
            return b.bar
    return bars[-1].bar
