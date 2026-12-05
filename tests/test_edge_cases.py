"""Targeted unit tests for review findings M1, M2, M3, N1, N2."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest

from engine.config import DEFAULT_CONFIG
from engine.features import build_bars
from engine.io import AudioLoadError, load_audio
from engine.match import match_onsets
from engine.metrics import compute_summary_and_sections
from engine.schema import BarBoundary, MatchedEvent, TempoPoint
from synth.generate import apply_perturbations, generate_type_a


def test_m1_build_bars_caps_long_reverb_tail_after_single_trailing_beat() -> None:
    """M1: 16 bars (32s) + 1 trailing beat + 5s reverb tail must not stretch bar 16 to 37s."""
    beat_times = np.arange(0.0, 32.5, 0.5)  # 65 beats (16 full bars + 1 trailing beat at 32.0s)
    bars = build_bars(beat_times, duration_sec=37.0, bpm=120.0, beats_per_bar=4)
    assert len(bars) == 16
    assert bars[-1].ref_start == pytest.approx(30.0)
    assert bars[-1].ref_end <= 32.5 + 1e-6


def test_m2_sections_first_window_includes_pre_beat_one_onsets() -> None:
    """M2: Onsets before bars[0].ref_start must be counted in sections[0] (matching bar=1)."""
    bars = [
        BarBoundary(bar=1, ref_start=0.55, ref_end=2.55),
        BarBoundary(bar=2, ref_start=2.55, ref_end=4.55),
        BarBoundary(bar=3, ref_start=4.55, ref_end=6.55),
        BarBoundary(bar=4, ref_start=6.55, ref_end=8.55),
    ]
    ref_onsets = np.array([0.05, 0.55, 2.55, 4.55, 6.55])
    events = [
        MatchedEvent(i=0, bar=1, t_ref=0.05, t_perf=0.07, dt_ms=20.0, trend_ms=0.0, delta_ms=20.0),
        MatchedEvent(i=1, bar=1, t_ref=0.55, t_perf=0.55, dt_ms=0.0, trend_ms=0.0, delta_ms=0.0),
        MatchedEvent(i=2, bar=2, t_ref=2.55, t_perf=2.55, dt_ms=0.0, trend_ms=0.0, delta_ms=0.0),
        MatchedEvent(i=3, bar=3, t_ref=4.55, t_perf=4.55, dt_ms=0.0, trend_ms=0.0, delta_ms=0.0),
        MatchedEvent(i=4, bar=4, t_ref=6.55, t_perf=6.55, dt_ms=0.0, trend_ms=0.0, delta_ms=0.0),
    ]
    tempo = [TempoPoint(bar_start=1, bar_end=4, ref_center_sec=4.55, r=1.0, tempo_dev_pct=0.0)]

    summary, sections, _ = compute_summary_and_sections(
        events=events,
        ref_onsets=ref_onsets,
        bars=bars,
        tempo_points=tempo,
        summary_tempo_dev_pct=0.0,
        config=DEFAULT_CONFIG,
    )
    assert len(sections) == 1
    assert sections[0].coverage == pytest.approx(summary.coverage)
    assert sections[0].mae_ms == pytest.approx(4.0)  # (20 + 0 + 0 + 0 + 0) / 5


def test_m3_combined_perturbations_apply_gain_and_noise_across_full_track() -> None:
    """M3: gain_db scales count-in too, and snr_db noise covers leading silence as well."""
    sr = DEFAULT_CONFIG.sr
    y_ref, _, _ = generate_type_a(bpm=120.0, n_bars=4, subdivision=1, global_r=1.0, seed=91)
    y_pert, _ = apply_perturbations(
        y_ref,
        sr=sr,
        gain_db=-12.0,
        snr_db=30.0,
        leading_silence_sec=1.0,
        count_in_beats=4,
        count_in_bpm=120.0,
        seed=92,
    )
    # Leading 1s silence should now contain background noise (non-zero RMS)
    lead_rms = float(np.sqrt(np.mean(y_pert[:sr].astype(np.float64) ** 2)))
    assert lead_rms > 1e-5
    # Count-in region (1s..3s) peak should also be attenuated by -12dB (well below 0.4)
    ci_peak = float(np.max(np.abs(y_pert[sr : 3 * sr])))
    assert ci_peak < 0.4


def test_n1_corrupted_audio_error_includes_exception_type(tmp_path: Path) -> None:
    """N1: Corrupted file error message should include exception class name, not empty suffix."""
    bad = tmp_path / "corrupt.wav"
    bad.write_bytes(b"not a real wav header at all")
    with pytest.raises(AudioLoadError) as exc_info:
        load_audio(bad, sr=22050)
    msg = str(exc_info.value)
    assert not msg.rstrip().endswith(":")


def test_n2_match_onsets_handles_unsorted_perf_onsets() -> None:
    """N2: Standalone match_onsets safely handles unsorted perf_onsets and keeps t_perf sorted."""
    ref = np.array([1.0, 2.0, 3.0])
    perf_unsorted = np.array([3.01, 1.02, 2.01])
    res = match_onsets(ref, perf_unsorted, t_hat=ref, match_window_ms=70.0)
    assert len(res.pairs) == 3
    t_perfs = [p.t_perf for p in res.pairs]
    assert t_perfs == [1.02, 2.01, 3.01]
