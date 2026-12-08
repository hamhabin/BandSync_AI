"""Audio feature extraction and reference bar boundary construction (SPEC §5.2 & §5.5)."""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import librosa
import numpy as np

from engine.config import AnalysisConfig
from engine.preprocess import PreprocessedTrack, preprocess_audio
from engine.schema import BarBoundary


@dataclass(frozen=True)
class TrackFeatures:
    """Extracted onset, DTW frame features, and beat/BPM estimates in analysis-local time (sec)."""

    onset_times: np.ndarray  # shape (N_onsets,), seconds
    onset_env: np.ndarray  # shape (T,), aligned with dtw_hop
    chroma: np.ndarray  # shape (12, T), aligned with dtw_hop
    bpm: float
    beat_times: np.ndarray  # shape (N_beats,), seconds


def validate_bpm_override(bpm_override: float | None) -> float | None:
    """Validate optional manual BPM override."""
    if bpm_override is None:
        return None
    val = float(bpm_override)
    if not math.isfinite(val) or val <= 0.0:
        raise ValueError(f"bpm_override must be a finite positive number (got {bpm_override}).")
    return val


def validate_bar1_start(bar1_start_sec: float | None) -> float | None:
    """Validate optional manual Bar 1 beat 1 timestamp (seconds)."""
    if bar1_start_sec is None:
        return None
    val = float(bar1_start_sec)
    if not math.isfinite(val) or val < 0.0:
        raise ValueError(
            f"bar1_start_sec must be a finite non-negative number (got {bar1_start_sec})."
        )
    return val


def _align_beats_to_bar1(beat_times: np.ndarray, local_bar1: float, bpm: float) -> np.ndarray:
    """Slice or anchor tracked beats so Bar 1 starts at `local_bar1` (analysis-local sec)."""
    anchor = max(0.0, float(local_bar1))
    if beat_times.size == 0:
        return np.array([anchor], dtype=np.float64)

    ibi = float(np.median(np.diff(beat_times))) if beat_times.size >= 2 else 60.0 / max(bpm, 30.0)
    nearest_idx = int(np.argmin(np.abs(beat_times - anchor)))
    if abs(float(beat_times[nearest_idx]) - anchor) <= 0.55 * ibi:
        return beat_times[nearest_idx:]
    trailing = beat_times[beat_times > anchor + 0.45 * ibi]
    return np.concatenate([np.array([anchor], dtype=np.float64), trailing])


def extract_features(
    y: np.ndarray,
    config: AnalysisConfig,
    *,
    extract_beats: bool = True,
    bpm_override: float | None = None,
) -> TrackFeatures:
    """Extract high-res onsets (`onset_hop`), DTW features (`dtw_hop`), and optional beats/BPM."""
    bpm_fixed = validate_bpm_override(bpm_override)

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
        beat_kwargs: dict[str, float] = {}
        if bpm_fixed is not None:
            beat_kwargs["bpm"] = bpm_fixed
            beat_kwargs["start_bpm"] = bpm_fixed
        tempo_raw, beat_frames = librosa.beat.beat_track(
            y=y,
            sr=config.sr,
            hop_length=beat_hop,
            **beat_kwargs,
        )
        tempo_arr = np.asarray(tempo_raw, dtype=np.float64).reshape(-1)
        if bpm_fixed is not None:
            bpm = bpm_fixed
        else:
            bpm = float(tempo_arr[0]) if tempo_arr.size > 0 and tempo_arr[0] > 0.0 else 120.0
        beat_times = librosa.frames_to_time(
            beat_frames,
            sr=config.sr,
            hop_length=beat_hop,
        ).astype(np.float64)
    else:
        bpm = bpm_fixed if bpm_fixed is not None else 120.0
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
    *,
    bar1_start_sec: float | None = None,
    offset_sec: float = 0.0,
) -> list[BarBoundary]:
    """Build 1-indexed bar boundaries on the reference timeline (SPEC §5.5).

    Assumes `beats_per_bar` beats per bar with the first tracked beat as Bar 1 start
    (or `bar1_start_sec` when provided). Falls back cleanly to BPM-derived grid if
    too few beats were tracked. Shifts output times by `offset_sec` when > 0.
    """
    bpb = max(1, int(beats_per_bar))
    dur = max(0.0, float(duration_sec))
    shift = float(offset_sec)
    local_bar1 = validate_bar1_start(bar1_start_sec)

    beats = np.sort(beat_times)
    if local_bar1 is not None:
        beats = _align_beats_to_bar1(beats, local_bar1, bpm)

    if beats.size < 2:
        bar_dur = (60.0 / max(bpm, 30.0)) * bpb
        grid_origin = (
            max(0.0, float(beats[0]))
            if beats.size == 1
            else (max(0.0, local_bar1) if local_bar1 is not None else 0.0)
        )
        span = max(0.0, dur - grid_origin)
        n_bars = max(1, int(np.ceil(span / bar_dur))) if span > 0 else 1
        bars: list[BarBoundary] = []
        for idx in range(n_bars):
            start = grid_origin + idx * bar_dur
            end = min(dur, grid_origin + (idx + 1) * bar_dur)
            if end > start:
                bars.append(
                    BarBoundary(
                        bar=idx + 1,
                        ref_start=float(start + shift),
                        ref_end=float(end + shift),
                    )
                )
        if not bars:
            bars.append(
                BarBoundary(bar=1, ref_start=float(shift), ref_end=float(max(dur, 1e-3) + shift))
            )
        return bars

    ibi = float(np.median(np.diff(beats)))
    bars = []
    bar_idx = 1
    i = 0
    n_beats = int(beats.size)

    while i < n_beats:
        start = float(beats[i])
        next_i = i + bpb
        if next_i < n_beats:
            end = float(beats[next_i])
        else:
            # Estimate final bar end using median inter-beat interval, clamped to track duration
            remaining_beats = n_beats - i
            if remaining_beats < 2 and bars:
                # Tiny trailing beat after last full bar: extend by at most 1 beat (avoid tail skew)
                last = bars[-1]
                est_tail = min(dur, float(beats[i]) + ibi) + shift
                bars[-1] = BarBoundary(
                    bar=last.bar,
                    ref_start=last.ref_start,
                    ref_end=max(last.ref_end, float(est_tail)),
                )
                break
            est_end = start + bpb * ibi
            end = min(dur, est_end) if dur > start else est_end

        if end > start:
            bars.append(
                BarBoundary(
                    bar=bar_idx,
                    ref_start=float(start + shift),
                    ref_end=float(end + shift),
                )
            )
            bar_idx += 1
        i = next_i

    if not bars:
        bars.append(
            BarBoundary(bar=1, ref_start=float(shift), ref_end=float(max(dur, 1e-3) + shift))
        )
    return bars


def slice_and_shift_bars(
    bars_orig: list[BarBoundary],
    range_start_sec: float,
    range_end_sec: float,
) -> list[BarBoundary]:
    """Keep bars overlapping `[range_start_sec, range_end_sec]` and shift to local 0.0s origin."""
    tol = 1e-3
    span = max(0.0, float(range_end_sec - range_start_sec))
    sliced: list[BarBoundary] = []
    for b in bars_orig:
        if b.ref_end > range_start_sec + tol and b.ref_start < range_end_sec - tol:
            local_start = max(0.0, b.ref_start - range_start_sec)
            local_end = min(span, b.ref_end - range_start_sec)
            if local_end > local_start + 1e-4:
                sliced.append(
                    BarBoundary(
                        bar=b.bar,
                        ref_start=float(local_start),
                        ref_end=float(local_end),
                    )
                )
    return sliced


def preview_reference_bars(
    ref_path: str | Path,
    config: AnalysisConfig,
    *,
    bpm_override: float | None = None,
    bar1_start_sec: float | None = None,
    filename: str | None = None,
) -> tuple[PreprocessedTrack, float, list[BarBoundary]]:
    """Extract reference bar boundaries in original audio coordinates (seconds)."""
    bpm_fixed = validate_bpm_override(bpm_override)
    bar1_orig = validate_bar1_start(bar1_start_sec)

    ref_track = preprocess_audio(ref_path, config, filename=filename)
    if bar1_orig is not None and bar1_orig >= ref_track.range_sec[1]:
        raise ValueError(
            f"bar1_start_sec ({bar1_orig:.2f}s) must be earlier than active reference end "
            f"({ref_track.range_sec[1]:.2f}s)."
        )

    feat = extract_features(
        ref_track.y,
        config,
        extract_beats=True,
        bpm_override=bpm_fixed,
    )
    local_bar1 = max(0.0, bar1_orig - ref_track.offset_sec) if bar1_orig is not None else None
    active_dur = float(len(ref_track.y) / config.sr)
    bars_orig = build_bars(
        beat_times=feat.beat_times,
        duration_sec=active_dur,
        bpm=feat.bpm,
        beats_per_bar=config.beats_per_bar,
        bar1_start_sec=local_bar1,
        offset_sec=ref_track.offset_sec,
    )
    return ref_track, feat.bpm, bars_orig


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
