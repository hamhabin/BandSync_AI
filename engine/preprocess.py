"""Audio preprocessing: peak normalization, silence trim, and analysis range slicing (SPEC §5.1)."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import librosa
import numpy as np

from engine.config import AnalysisConfig
from engine.io import AudioLoadError, load_audio


@dataclass(frozen=True)
class PreprocessedTrack:
    """Preprocessed mono audio whose start corresponds to 0.0s in analysis coordinates."""

    y: np.ndarray
    sr: int
    filename: str
    duration_sec: float
    offset_sec: float
    range_sec: tuple[float, float]


def preprocess_audio(
    path: str | Path,
    config: AnalysisConfig,
    *,
    start_sec: float | None = None,
    end_sec: float | None = None,
    filename: str | None = None,
) -> PreprocessedTrack:
    """Load, peak-normalize, trim silence, and optionally slice `[start_sec, end_sec]`.

    Coordinates:
    - `duration_sec`: original audio total duration (sec).
    - `offset_sec`: leading silence trimmed by `librosa.effects.trim(top_db=trim_top_db)` (sec).
    - `range_sec`: analyzed `(actual_start, actual_end)` in original audio coordinates (sec).
    - Returned `y` always starts at 0.0s in analysis coordinates.
    """
    file_path = Path(path)
    display_name = filename or file_path.name
    y_raw = load_audio(file_path, sr=config.sr, display_name=display_name)
    duration_sec = float(len(y_raw) / config.sr)

    y_norm = librosa.util.normalize(y_raw).astype(np.float32, copy=False)
    _, trim_idx = librosa.effects.trim(y_norm, top_db=config.trim_top_db)
    trim_start_sample = int(trim_idx[0])
    trim_end_sample = int(trim_idx[1])
    offset_sec = float(trim_start_sample / config.sr)
    trim_end_sec = float(trim_end_sample / config.sr)

    if start_sec is None and end_sec is None:
        s0 = trim_start_sample
        s1 = trim_end_sample
    else:
        req_start = offset_sec if start_sec is None else float(start_sec)
        req_end = trim_end_sec if end_sec is None else float(end_sec)
        if not (np.isfinite(req_start) and np.isfinite(req_end)):
            raise AudioLoadError("Analysis range start_sec and end_sec must be finite numbers.")
        if req_start < 0.0:
            raise AudioLoadError(f"Analysis start_sec must be >= 0 (got {req_start}).")
        if req_end <= req_start:
            raise AudioLoadError(
                f"Analysis range end_sec ({req_end}) must be greater than start_sec ({req_start})."
            )
        s0 = max(0, min(len(y_norm), int(round(req_start * config.sr))))
        s1 = max(0, min(len(y_norm), int(round(req_end * config.sr))))

    y_slice = y_norm[s0:s1]
    if y_slice.size == 0 or float(np.max(np.abs(y_slice))) < 1e-8:
        raise AudioLoadError(
            f"Selected analysis range [{s0 / config.sr:.2f}s, {s1 / config.sr:.2f}s] "
            f"for '{display_name}' is empty or silent."
        )

    # Re-normalize the active analysis slice to unit peak for consistent feature scaling
    y_slice = librosa.util.normalize(y_slice).astype(np.float32, copy=False)
    actual_range = (float(s0 / config.sr), float(s1 / config.sr))

    return PreprocessedTrack(
        y=y_slice,
        sr=config.sr,
        filename=display_name,
        duration_sec=duration_sec,
        offset_sec=offset_sec,
        range_sec=actual_range,
    )
