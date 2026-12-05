"""Synthetic ground-truth audio generator (SPEC.md §10: Type A, Type B, perturbations)."""

from __future__ import annotations

import argparse
import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import librosa
import numpy as np
import soundfile as sf

from synth.samples import (
    make_chord_pluck,
    make_hihat,
    make_kick,
    make_snare,
    make_stick_click,
    mix_sample,
)

# 8-bar distinct chord progression (MIDI notes) so chroma_cqt uniquely anchors bars for DTW/subseq
CHORD_PROGRESSION: list[tuple[int, ...]] = [
    (48, 52, 55, 60),  # C major
    (55, 59, 62, 67),  # G major
    (57, 60, 64, 69),  # A minor
    (53, 57, 60, 65),  # F major
    (50, 53, 57, 62),  # D minor
    (52, 55, 59, 64),  # E minor
    (53, 57, 60, 64),  # Fmaj7
    (55, 59, 62, 65),  # G7
]


@dataclass
class SynthEventTruth:
    index: int
    bar: int
    beat: float
    kind: str
    t_ref: float
    t_perf_trend: float
    t_perf: float
    shift_ms: float


@dataclass
class SynthTruth:
    synth_type: str
    sr: int
    bpm: float
    n_bars: int
    beats_per_bar: int
    subdivision: int
    section_rates: list[dict[str, Any]]
    events: list[SynthEventTruth]
    perturbations: dict[str, Any]

    def to_dict(self) -> dict[str, Any]:
        return {
            "synth_type": self.synth_type,
            "sr": self.sr,
            "bpm": self.bpm,
            "n_bars": self.n_bars,
            "beats_per_bar": self.beats_per_bar,
            "subdivision": self.subdivision,
            "section_rates": self.section_rates,
            "events": [asdict(e) for e in self.events],
            "perturbations": self.perturbations,
        }


def _build_bar_rates(
    n_bars: int,
    global_r: float = 1.0,
    section_rates: list[tuple[int, int, float]] | None = None,
) -> list[float]:
    """Return tempo ratio `r` (t_perf / t_ref) for each 1-indexed bar."""
    rates = [float(global_r)] * n_bars
    if section_rates:
        for bar_start, bar_end, r_val in section_rates:
            for b in range(max(1, bar_start), min(n_bars, bar_end) + 1):
                rates[b - 1] = float(r_val)
    return rates


def _map_ref_to_perf_piecewise(
    t_ref: float,
    bar_dur: float,
    bar_rates: list[float],
    lead_in_sec: float,
) -> float:
    """Exact continuous piecewise-linear tempo warp from reference time to performance time."""
    rel = t_ref - lead_in_sec
    if rel <= 0.0:
        return lead_in_sec + rel * bar_rates[0]

    acc = 0.0
    remaining = rel
    for r_bar in bar_rates:
        if remaining <= bar_dur:
            acc += remaining * r_bar
            return lead_in_sec + acc
        acc += bar_dur * r_bar
        remaining -= bar_dur
    # Beyond last bar: extrapolate with last bar's rate
    acc += remaining * bar_rates[-1]
    return lead_in_sec + acc


def _render_hit_track(
    hit_specs: list[tuple[float, str, int]],
    sr: int,
    total_duration: float,
    seed: int,
) -> np.ndarray:
    """Render percussive + harmonic hits into mono float32 waveform."""
    n_samples = int(np.ceil(total_duration * sr))
    buf = np.zeros(n_samples, dtype=np.float32)

    kick = make_kick(sr)
    snare = make_snare(sr, seed=seed + 1)
    hihat = make_hihat(sr, seed=seed + 2)
    chords = [make_chord_pluck(notes, sr=sr) for notes in CHORD_PROGRESSION]

    for t_sec, kind, bar_idx in hit_specs:
        pos = int(round(t_sec * sr))
        chord = chords[(bar_idx - 1) % len(chords)]
        if kind == "kick":
            mix_sample(buf, kick, pos, gain=0.95)
            mix_sample(buf, chord, pos, gain=0.35)
        elif kind == "snare":
            mix_sample(buf, snare, pos, gain=0.85)
            mix_sample(buf, chord, pos, gain=0.22)
        elif kind == "hihat":
            mix_sample(buf, hihat, pos, gain=0.55)
        elif kind == "kick_hat":
            mix_sample(buf, kick, pos, gain=0.9)
            mix_sample(buf, hihat, pos, gain=0.35)
            mix_sample(buf, chord, pos, gain=0.32)

    peak = float(np.max(np.abs(buf)))
    if peak > 1e-8:
        buf = (buf / peak) * 0.9
    return buf


def generate_type_a(
    bpm: float = 120.0,
    n_bars: int = 16,
    beats_per_bar: int = 4,
    subdivision: int = 1,
    global_r: float = 1.0,
    section_rates: list[tuple[int, int, float]] | None = None,
    hit_shifts_ms: dict[int, float] | None = None,
    sr: int = 22050,
    seed: int = 42,
    lead_in_sec: float = 0.05,
    tail_sec: float = 0.4,
) -> tuple[np.ndarray, np.ndarray, SynthTruth]:
    """Generate Type A reference & performance audio with exact ground-truth timing.

    Args:
        bpm: Reference tempo in beats per minute.
        n_bars: Number of bars.
        beats_per_bar: Beats per bar (default 4).
        subdivision: Hits per beat (1=quarter notes, 2=eighth notes, 4=sixteenth hi-hat density).
        global_r: Global tempo ratio r = t_perf / t_ref (1.05 = 5% slower).
        section_rates: Optional list of (bar_start, bar_end, r) 1-indexed inclusive overrides.
        hit_shifts_ms: Optional dict mapping 0-based event index -> timing shift in ms (+ = late).
        sr: Sample rate.
        seed: Random seed for deterministic percussive noise.
        lead_in_sec: Small silent lead-in before beat 1 so spectral flux detects beat 0 cleanly.
        tail_sec: Tail duration after final hit.

    Returns:
        (y_ref, y_perf, truth)
    """
    beat_dur = 60.0 / bpm
    bar_dur = beat_dur * beats_per_bar
    step_dur = beat_dur / subdivision
    bar_rates = _build_bar_rates(n_bars, global_r=global_r, section_rates=section_rates)
    shifts = hit_shifts_ms or {}

    ref_specs: list[tuple[float, str, int]] = []
    perf_specs: list[tuple[float, str, int]] = []
    events: list[SynthEventTruth] = []

    idx = 0
    for bar in range(1, n_bars + 1):
        bar_t0 = lead_in_sec + (bar - 1) * bar_dur
        for beat_i in range(beats_per_bar):
            for sub_i in range(subdivision):
                t_ref = bar_t0 + beat_i * beat_dur + sub_i * step_dur
                if sub_i == 0:
                    kind = "kick" if beat_i in (0, 2) else "snare"
                else:
                    kind = "hihat"

                t_perf_trend = _map_ref_to_perf_piecewise(t_ref, bar_dur, bar_rates, lead_in_sec)
                shift_ms = float(shifts.get(idx, 0.0))
                t_perf = max(0.005, t_perf_trend + shift_ms / 1000.0)

                ref_specs.append((t_ref, kind, bar))
                perf_specs.append((t_perf, kind, bar))
                events.append(
                    SynthEventTruth(
                        index=idx,
                        bar=bar,
                        beat=float(beat_i + sub_i / subdivision),
                        kind=kind,
                        t_ref=t_ref,
                        t_perf_trend=t_perf_trend,
                        t_perf=t_perf,
                        shift_ms=shift_ms,
                    )
                )
                idx += 1

    ref_total = lead_in_sec + n_bars * bar_dur + tail_sec
    perf_total = max(e.t_perf for e in events) + tail_sec if events else lead_in_sec + tail_sec

    y_ref = _render_hit_track(ref_specs, sr=sr, total_duration=ref_total, seed=seed)
    y_perf = _render_hit_track(perf_specs, sr=sr, total_duration=perf_total, seed=seed)

    # Summarize contiguous section rates for truth.json
    rate_summary: list[dict[str, Any]] = []
    b_start = 1
    for b in range(2, n_bars + 2):
        if b > n_bars or bar_rates[b - 1] != bar_rates[b_start - 1]:
            r_val = bar_rates[b_start - 1]
            rate_summary.append(
                {
                    "bar_start": b_start,
                    "bar_end": b - 1,
                    "r": r_val,
                    "expected_tempo_dev_pct": (1.0 / r_val - 1.0) * 100.0,
                }
            )
            b_start = b

    truth = SynthTruth(
        synth_type="A",
        sr=sr,
        bpm=bpm,
        n_bars=n_bars,
        beats_per_bar=beats_per_bar,
        subdivision=subdivision,
        section_rates=rate_summary,
        events=events,
        perturbations={},
    )
    return y_ref, y_perf, truth


def generate_type_b(
    y_ref: np.ndarray,
    sr: int = 22050,
    global_r: float = 1.05,
    segment_rates: list[tuple[float, float, float]] | None = None,
) -> tuple[np.ndarray, dict[str, Any]]:
    """Generate Type B tempo-warped audio via librosa.effects.time_stretch (SPEC §10).

    Note: `librosa.effects.time_stretch(y, rate=...)` speeds up when rate > 1.
    Therefore tempo ratio `r = 1.05` (5% slower, tempo_dev_pct = -4.76%) uses `rate = 1.0 / 1.05`.
    Never applies individual hit shifts (not well-defined on mixed real audio).
    """
    y = np.asarray(y_ref, dtype=np.float32)
    if not segment_rates:
        rate = 1.0 / float(global_r)
        y_perf = librosa.effects.time_stretch(y, rate=rate).astype(np.float32)
        truth = {
            "synth_type": "B",
            "sr": sr,
            "global_r": float(global_r),
            "expected_tempo_dev_pct": (1.0 / float(global_r) - 1.0) * 100.0,
            "segments": [
                {
                    "start_sec": 0.0,
                    "end_sec": len(y) / sr,
                    "r": float(global_r),
                    "expected_tempo_dev_pct": (1.0 / float(global_r) - 1.0) * 100.0,
                }
            ],
        }
        return y_perf, truth

    # Piecewise time-stretch with 10ms linear crossfade to avoid splice clicks
    fade_n = max(1, int(sr * 0.010))
    pieces: list[np.ndarray] = []
    seg_info: list[dict[str, Any]] = []
    for start_sec, end_sec, r_val in segment_rates:
        s0 = max(0, int(round(start_sec * sr)))
        s1 = min(len(y), int(round(end_sec * sr)))
        chunk = y[s0:s1]
        if len(chunk) == 0:
            continue
        stretched = librosa.effects.time_stretch(chunk, rate=1.0 / float(r_val)).astype(np.float32)
        pieces.append(stretched)
        seg_info.append(
            {
                "start_sec": start_sec,
                "end_sec": end_sec,
                "r": float(r_val),
                "expected_tempo_dev_pct": (1.0 / float(r_val) - 1.0) * 100.0,
            }
        )

    if not pieces:
        raise ValueError("No valid audio segments produced for Type B generation.")

    out = pieces[0]
    for nxt in pieces[1:]:
        xf = min(fade_n, len(out) // 2, len(nxt) // 2)
        if xf > 0:
            w = np.linspace(0.0, 1.0, xf, dtype=np.float32)
            blended = out[-xf:] * (1.0 - w) + nxt[:xf] * w
            out = np.concatenate([out[:-xf], blended, nxt[xf:]])
        else:
            out = np.concatenate([out, nxt])

    truth = {
        "synth_type": "B",
        "sr": sr,
        "segments": seg_info,
    }
    return out.astype(np.float32), truth


def apply_perturbations(
    y: np.ndarray,
    sr: int = 22050,
    *,
    gain_db: float | None = None,
    snr_db: float | None = None,
    leading_silence_sec: float = 0.0,
    count_in_beats: int = 0,
    count_in_bpm: float = 120.0,
    seed: int = 999,
) -> tuple[np.ndarray, dict[str, Any]]:
    """Apply SPEC §10 common perturbations for T6/T7 robustness tests.

    Order ensures realistic combined perturbations:
    1. Prepend leading silence and stick count-in.
    2. Apply global `gain_db` to the full track (so count-in scales consistently).
    3. Compute SNR noise level from main content RMS and add noise across the full waveform.
    """
    content = np.asarray(y, dtype=np.float32).copy()
    rng = np.random.default_rng(seed)
    meta: dict[str, Any] = {}

    prefix_parts: list[np.ndarray] = []
    added_prefix_sec = 0.0

    if leading_silence_sec > 0.0:
        sil_n = int(round(leading_silence_sec * sr))
        prefix_parts.append(np.zeros(sil_n, dtype=np.float32))
        added_prefix_sec += sil_n / sr
        meta["leading_silence_sec"] = float(leading_silence_sec)

    if count_in_beats > 0:
        beat_dur = 60.0 / count_in_bpm
        ci_dur = count_in_beats * beat_dur
        ci_buf = np.zeros(int(round(ci_dur * sr)), dtype=np.float32)
        stick = make_stick_click(sr, seed=seed + 7)
        for b in range(count_in_beats):
            mix_sample(ci_buf, stick, int(round(b * beat_dur * sr)), gain=0.8)
        prefix_parts.append(ci_buf)
        added_prefix_sec += len(ci_buf) / sr
        meta["count_in_beats"] = count_in_beats
        meta["count_in_bpm"] = float(count_in_bpm)

    out = np.concatenate([*prefix_parts, content]).astype(np.float32) if prefix_parts else content
    content_start_sample = len(out) - len(content)

    if gain_db is not None:
        scale = float(10.0 ** (gain_db / 20.0))
        out = out * scale
        meta["gain_db"] = float(gain_db)

    if snr_db is not None:
        active = out[content_start_sample:]
        rms_sig = float(np.sqrt(np.mean(active.astype(np.float64) ** 2)))
        if rms_sig > 1e-10:
            rms_noise = rms_sig / (10.0 ** (snr_db / 20.0))
            noise = rng.normal(0.0, rms_noise, size=len(out)).astype(np.float32)
            out = out + noise
        meta["snr_db"] = float(snr_db)

    meta["perf_content_start_sec"] = added_prefix_sec
    return out, meta


def save_synth_pair(
    out_dir: str | Path,
    y_ref: np.ndarray,
    y_perf: np.ndarray,
    truth: SynthTruth | dict[str, Any],
    sr: int = 22050,
    prefix: str = "case",
) -> tuple[Path, Path, Path]:
    """Save ref.wav, perf.wav, and truth.json into `out_dir`."""
    target = Path(out_dir)
    target.mkdir(parents=True, exist_ok=True)
    ref_path = target / f"{prefix}_ref.wav"
    perf_path = target / f"{prefix}_perf.wav"
    truth_path = target / f"{prefix}_truth.json"

    sf.write(str(ref_path), y_ref, sr)
    sf.write(str(perf_path), y_perf, sr)
    payload = truth.to_dict() if isinstance(truth, SynthTruth) else truth
    truth_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    return ref_path, perf_path, truth_path


def _cli(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Generate deterministic BandSync AI synthetic demo WAV pair (ref + perf)."
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=Path("data/synth"),
        help="Output directory for generated WAV and truth JSON (default: data/synth)",
    )
    parser.add_argument(
        "--prefix",
        default="demo",
        help="Filename prefix (default: demo -> demo_ref.wav, demo_perf.wav, demo_truth.json)",
    )
    args = parser.parse_args(argv)

    # 16 bars @ 120 BPM: bars 1-8 steady (r=1.00) with ±55-60ms shifts in bars 4-6 ('timing' flag),
    # bars 9-16 slowed (r=1.08, -7.4% -> 'tempo' flag)
    hit_shifts = {13: 58.0, 15: -56.0, 17: 60.0, 19: -55.0, 21: 57.0, 23: -58.0}
    y_ref, y_perf, truth = generate_type_a(
        bpm=120.0,
        n_bars=16,
        subdivision=1,
        section_rates=[(1, 8, 1.00), (9, 16, 1.08)],
        hit_shifts_ms=hit_shifts,
        seed=2026,
    )
    ref_p, perf_p, truth_p = save_synth_pair(args.out_dir, y_ref, y_perf, truth, prefix=args.prefix)
    print(f"Generated synthetic demo dataset:\n  - {ref_p}\n  - {perf_p}\n  - {truth_p}")
    return 0


if __name__ == "__main__":
    raise SystemExit(_cli())
