"""Audio file loading and validation for BandSync AI engine (SPEC.md §5.1)."""

from __future__ import annotations

from pathlib import Path

import librosa
import numpy as np


class AudioLoadError(ValueError):
    """Raised when an input audio file cannot be decoded, is empty, or is completely silent."""


def load_audio(path: str | Path, sr: int, *, display_name: str | None = None) -> np.ndarray:
    """Load an audio file as mono float32 resampled to `sr`, validating non-empty content."""
    file_path = Path(path)
    label = display_name or file_path.name
    if not file_path.exists() or not file_path.is_file():
        raise AudioLoadError(f"Audio file not found: {label}")

    try:
        y, _ = librosa.load(str(file_path), sr=sr, mono=True)
    except Exception as exc:
        detail = f"{type(exc).__name__}: {exc}" if str(exc) else type(exc).__name__
        raise AudioLoadError(f"Failed to decode audio file '{label}': {detail}") from exc

    if y is None or y.size == 0:
        raise AudioLoadError(f"Audio file '{label}' is empty.")

    if not np.all(np.isfinite(y)):
        raise AudioLoadError(f"Audio file '{label}' contains NaN or infinite samples.")

    if float(np.max(np.abs(y))) < 1e-8:
        raise AudioLoadError(f"Audio file '{label}' is silent.")

    return y.astype(np.float32, copy=False)
