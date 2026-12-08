"""Build realistic multi-take demo WAVs from an open-source full-mix track (SPEC §10 Type B).

Design constraints (per independent review):
- Never imports `engine` or `api` (keeps `synth/` strictly isolated).
- Uses a single full-mix WAV only (never shifts individual instrument stems).
- Resamples input deterministically to `sr=22050` mono via `librosa.load` before Type B warping
  (prevents 16 kHz BabySlakh sample-rate mismatch with `synth.generate`).
- Verifies `len(perf_trimmed) > len(ref_trimmed)` for `take2` (count-in / `use_subseq=true`) so
  Subsequence DTW never triggers `subseq_fallback_ref_longer_than_perf`.

Usage:
    uv run python -m synth.build_demo_takes \
        --src data/raw/babyslakh_16k/Track00001/mix.wav \
        --out-dir data/synth \
        --prefix babyslakh_demo \
        --start 10.0 \
        --duration 75.0 \
        --bpm 120.0
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import librosa
import numpy as np
import soundfile as sf

from synth.generate import apply_perturbations, generate_type_b
from synth.samples import make_stick_click, mix_sample


def _apply_edge_fades(y: np.ndarray, sr: int, fade_sec: float = 0.030) -> np.ndarray:
    """Apply smooth cosine fade-in and fade-out at clip boundaries."""
    out = np.asarray(y, dtype=np.float32).copy()
    n_fade = min(len(out) // 4, max(1, int(round(fade_sec * sr))))
    if n_fade > 1:
        ramp = (0.5 * (1.0 - np.cos(np.linspace(0.0, np.pi, n_fade)))).astype(np.float32)
        out[:n_fade] *= ramp
        out[-n_fade:] *= ramp[::-1]
    return out


def _peak_normalize(y: np.ndarray, target_peak: float = 0.9) -> np.ndarray:
    out = np.asarray(y, dtype=np.float32)
    peak = float(np.max(np.abs(out))) if len(out) > 0 else 0.0
    if peak > 1e-8:
        out = (out / peak) * float(target_peak)
    return out.astype(np.float32)


def _trimmed_len(y: np.ndarray, top_db: float = 40.0) -> int:
    trimmed, _ = librosa.effects.trim(y, top_db=top_db)
    return int(len(trimmed))


def load_reference_slice(
    src_path: str | Path,
    *,
    sr: int = 22050,
    start_sec: float = 0.0,
    duration_sec: float | None = 75.0,
) -> tuple[np.ndarray, float]:
    """Load and resample a single full-mix WAV to `sr` Hz mono and slice cleanly."""
    y, _ = librosa.load(str(src_path), sr=sr, mono=True)
    if len(y) == 0:
        raise ValueError(f"Loaded empty audio from {src_path}")

    s0 = max(0, int(round(start_sec * sr)))
    if s0 >= len(y):
        raise ValueError(f"start_sec={start_sec} exceeds track duration {len(y) / sr:.2f}s")

    if duration_sec is not None and duration_sec > 0:
        s1 = min(len(y), s0 + int(round(duration_sec * sr)))
    else:
        s1 = len(y)

    sliced = y[s0:s1]
    if len(sliced) < int(sr * 10):
        raise ValueError(f"Sliced clip too short ({len(sliced) / sr:.2f}s < 10s)")

    sliced = _apply_edge_fades(sliced, sr=sr, fade_sec=0.030)
    sliced = _peak_normalize(sliced, target_peak=0.9)
    return sliced, float(len(sliced) / sr)


def build_demo_takes(
    src_path: str | Path,
    out_dir: str | Path = Path("data/synth"),
    *,
    prefix: str = "babyslakh_demo",
    sr: int = 22050,
    start_sec: float = 0.0,
    duration_sec: float = 75.0,
    count_in_bpm: float | None = None,
    seed: int = 2026,
    trim_top_db: float = 40.0,
) -> dict[str, Any]:
    """Generate reference WAV + 3 realistic Type B demo takes from a single full-mix WAV.

    Takes:
      1. `take1_tempo_drift`: steady opening, dragging middle (`r=1.08`, -7.4% -> tempo flag),
         mildly slow ending (`r=1.02`).
      2. `take2_countin_mixed`: 1.8s silence + 4-beat stick count-in (`use_subseq=true`),
         early rush (`r=0.94`, +6.4%) + longer drag (`r=1.07`, -6.5%) + recovery (`r=1.01`).
         Weighted mean `r > 1.02` guarantees `len(perf_trimmed) > len(ref_trimmed)`.
      3. `take3_improved`: tightened rehearsal take (`r=1.01` -> `r=1.00`) for P1-2 multi-take
         improvement comparison.
    """
    src = Path(src_path)
    target = Path(out_dir)
    target.mkdir(parents=True, exist_ok=True)

    y_ref, dur = load_reference_slice(src, sr=sr, start_sec=start_sec, duration_sec=duration_sec)
    ref_trimmed_n = _trimmed_len(y_ref, top_db=trim_top_db)

    if count_in_bpm is None or count_in_bpm <= 0:
        tempo_arr, _ = librosa.beat.beat_track(y=y_ref, sr=sr)
        detected_bpm = float(np.asarray(tempo_arr).reshape(-1)[0])
        count_in_bpm = detected_bpm if 50.0 <= detected_bpm <= 220.0 else 120.0

    # Take 1: Steady -> Dragging middle (-7.4%, triggers tempo flag) -> Mildly slow ending
    t1_segs = [
        (0.0, dur * 0.30, 1.00),
        (dur * 0.30, dur * 0.72, 1.08),
        (dur * 0.72, dur, 1.02),
    ]
    y_t1_raw, t1_truth = generate_type_b(y_ref, sr=sr, segment_rates=t1_segs)
    y_t1, t1_pert = apply_perturbations(y_t1_raw, sr=sr, gain_db=-1.5, snr_db=36.0, seed=seed + 1)

    # Take 2: Leading silence + realistic acoustic-level 4-beat stick count-in + mixed rush/drag.
    # Keep stick gain (0.08) proportional to band mix RMS over room ambience (SNR 32 dB) so
    # librosa.onset_detect normalization is not swamped by an artificial digital-silence impulse.
    # Weighted mean r ~ 1.029 > 1.00 guarantees len(perf_trimmed) > len(ref_trimmed) for subseq.
    t2_segs = [
        (0.0, dur * 0.20, 0.94),
        (dur * 0.20, dur * 0.75, 1.07),
        (dur * 0.75, dur, 1.01),
    ]
    y_t2_raw, t2_truth = generate_type_b(y_ref, sr=sr, segment_rates=t2_segs)
    beat_dur = 60.0 / float(count_in_bpm)
    sil_sec = 1.5
    sil_buf = np.zeros(int(round(sil_sec * sr)), dtype=np.float32)
    ci_buf = np.zeros(int(round(4 * beat_dur * sr)), dtype=np.float32)
    stick = make_stick_click(sr, seed=seed + 7)
    for b in range(4):
        mix_sample(ci_buf, stick, int(round(b * beat_dur * sr)), gain=0.08)
    y_t2_prefixed = np.concatenate([sil_buf, ci_buf, y_t2_raw]).astype(np.float32)
    # Apply subtle gain and room ambience (SNR 32 dB relative to main content RMS)
    scale_t2 = float(10.0 ** (-2.0 / 20.0))
    y_t2_scaled = y_t2_prefixed * scale_t2
    content_start = len(y_t2_scaled) - len(y_t2_raw)
    rms_sig = float(np.sqrt(np.mean(y_t2_scaled[content_start:].astype(np.float64) ** 2)))
    rng_t2 = np.random.default_rng(seed + 2)
    if rms_sig > 1e-10:
        rms_noise = rms_sig / (10.0 ** (32.0 / 20.0))
        y_t2 = (y_t2_scaled + rng_t2.normal(0.0, rms_noise, size=len(y_t2_scaled))).astype(
            np.float32
        )
    else:
        y_t2 = y_t2_scaled.astype(np.float32)
    t2_pert: dict[str, Any] = {
        "leading_silence_sec": sil_sec,
        "count_in_beats": 4,
        "count_in_bpm": float(count_in_bpm),
        "count_in_gain": 0.08,
        "gain_db": -2.0,
        "snr_db": 32.0,
        "perf_content_start_sec": float((len(sil_buf) + len(ci_buf)) / sr),
    }
    t2_trimmed_n = _trimmed_len(y_t2, top_db=trim_top_db)
    if t2_trimmed_n <= ref_trimmed_n:
        raise ValueError(
            f"take2 trimmed length ({t2_trimmed_n / sr:.2f}s) must exceed ref trimmed length "
            f"({ref_trimmed_n / sr:.2f}s) to avoid Subsequence DTW length-inversion fallback."
        )

    # Take 3: Tightened / improved take for P1-2 multi-take comparison
    t3_segs = [
        (0.0, dur * 0.50, 1.01),
        (dur * 0.50, dur, 1.00),
    ]
    y_t3_raw, t3_truth = generate_type_b(y_ref, sr=sr, segment_rates=t3_segs)
    y_t3, t3_pert = apply_perturbations(y_t3_raw, sr=sr, gain_db=-0.8, snr_db=38.0, seed=seed + 3)

    ref_path = target / f"{prefix}_ref.wav"
    t1_path = target / f"{prefix}_take1_tempo_drift.wav"
    t2_path = target / f"{prefix}_take2_countin_mixed.wav"
    t3_path = target / f"{prefix}_take3_improved.wav"
    manifest_path = target / f"{prefix}_manifest.json"

    sf.write(str(ref_path), y_ref, sr)
    sf.write(str(t1_path), y_t1, sr)
    sf.write(str(t2_path), y_t2, sr)
    sf.write(str(t3_path), y_t3, sr)

    manifest: dict[str, Any] = {
        "source_mix": str(src),
        "attribution": "BabySlakh (Manilow et al., 2019), CC BY 4.0 — single full-mix input only",
        "sr": sr,
        "slice_start_sec": float(start_sec),
        "ref_duration_sec": dur,
        "ref_trimmed_sec": float(ref_trimmed_n / sr),
        "count_in_bpm": float(count_in_bpm),
        "files": {
            "ref": str(ref_path),
            "take1": str(t1_path),
            "take2": str(t2_path),
            "take3": str(t3_path),
        },
        "takes": {
            "take1_tempo_drift": {
                "use_subseq": False,
                "trimmed_sec": float(_trimmed_len(y_t1, top_db=trim_top_db) / sr),
                "truth": t1_truth,
                "perturbations": t1_pert,
            },
            "take2_countin_mixed": {
                "use_subseq": True,
                "trimmed_sec": float(t2_trimmed_n / sr),
                "length_guard_ok": t2_trimmed_n > ref_trimmed_n,
                "truth": t2_truth,
                "perturbations": t2_pert,
            },
            "take3_improved": {
                "use_subseq": False,
                "trimmed_sec": float(_trimmed_len(y_t3, top_db=trim_top_db) / sr),
                "truth": t3_truth,
                "perturbations": t3_pert,
            },
        },
    }
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return manifest


def _cli(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Build 3 BandSync AI demo takes (Type B + perturbations) from a full-mix WAV."
    )
    parser.add_argument("--src", type=Path, required=True, help="Path to source full-mix WAV")
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path("data/synth"),
        help="Output directory (default: data/synth)",
    )
    parser.add_argument(
        "--prefix",
        default="babyslakh_demo",
        help="Output filename prefix (default: babyslakh_demo)",
    )
    parser.add_argument("--sr", type=int, default=22050, help="Target sample rate (default: 22050)")
    parser.add_argument("--start", type=float, default=0.0, help="Slice start seconds (default: 0)")
    parser.add_argument(
        "--duration", type=float, default=75.0, help="Slice duration seconds (default: 75)"
    )
    parser.add_argument(
        "--bpm",
        type=float,
        default=None,
        help="Optional count-in BPM override (auto-detected if omitted)",
    )
    parser.add_argument("--seed", type=int, default=2026, help="Random seed (default: 2026)")
    args = parser.parse_args(argv)

    manifest = build_demo_takes(
        args.src,
        out_dir=args.out_dir,
        prefix=args.prefix,
        sr=args.sr,
        start_sec=args.start,
        duration_sec=args.duration,
        count_in_bpm=args.bpm,
        seed=args.seed,
    )
    print(json.dumps(manifest["files"], indent=2, ensure_ascii=False))
    print(
        f"Ref trimmed: {manifest['ref_trimmed_sec']:.2f}s | "
        f"Take2 trimmed: {manifest['takes']['take2_countin_mixed']['trimmed_sec']:.2f}s | "
        f"Count-in BPM: {manifest['count_in_bpm']:.1f}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(_cli())
