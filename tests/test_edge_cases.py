"""Targeted unit tests for review findings M1, M2, M3, N1, N2."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

from engine.arrangement import detect_fadeout
from engine.config import DEFAULT_CONFIG
from engine.features import build_bars, preview_reference_bars
from engine.io import AudioLoadError, load_audio
from engine.match import match_onsets
from engine.metrics import compute_summary_and_sections
from engine.pipeline import analyze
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


def test_issue2_zero_ref_onsets_section_emits_no_onsets_not_low_coverage() -> None:
    """Issue #2: Sections with sec_n_ref == 0 must get 'no_onsets', never 'low_coverage'."""
    bars = [
        BarBoundary(bar=i + 1, ref_start=float(i * 2), ref_end=float((i + 1) * 2)) for i in range(8)
    ]
    # Bars 1-4 have onsets; bars 5-8 are a silent break (0 ref onsets)
    ref_onsets = np.array([0.0, 2.0, 4.0, 6.0])
    events = [
        MatchedEvent(
            i=idx,
            bar=idx + 1,
            t_ref=float(idx * 2),
            t_perf=float(idx * 2),
            dt_ms=0.0,
            trend_ms=0.0,
            delta_ms=0.0,
        )
        for idx in range(4)
    ]
    tempo = [
        TempoPoint(bar_start=1, bar_end=4, ref_center_sec=4.0, r=1.0, tempo_dev_pct=0.0),
        TempoPoint(bar_start=5, bar_end=8, ref_center_sec=12.0, r=1.0, tempo_dev_pct=0.0),
    ]

    summary, sections, warnings = compute_summary_and_sections(
        events=events,
        ref_onsets=ref_onsets,
        bars=bars,
        tempo_points=tempo,
        summary_tempo_dev_pct=0.0,
        config=DEFAULT_CONFIG,
    )
    assert summary.coverage == pytest.approx(1.0)
    assert warnings == []
    assert sections[0].flags == []
    assert sections[1].flags == ["no_onsets"]
    assert "low_coverage" not in sections[1].flags
    assert sections[1].mae_ms is None
    assert sections[1].coverage == 0.0


def test_issue2_same_file_with_silent_break_has_zero_low_coverage(tmp_path: Path) -> None:
    """Issue #2 regression: identical file with a middle break has 0 'low_coverage' flags."""
    sr = DEFAULT_CONFIG.sr
    y_part1, _, _ = generate_type_a(bpm=120.0, n_bars=8, subdivision=2, global_r=1.0, seed=101)
    y_part2, _, _ = generate_type_a(bpm=120.0, n_bars=8, subdivision=2, global_r=1.0, seed=102)
    y_break = np.zeros(10 * sr, dtype=y_part1.dtype)
    y_full = np.concatenate([y_part1, y_break, y_part2])

    wav_path = tmp_path / "same_with_break.wav"
    sf.write(str(wav_path), y_full, sr)

    res = analyze(wav_path, wav_path)
    assert res.summary.coverage > 0.95
    assert "low_coverage" not in res.warnings
    assert all("low_coverage" not in sec.flags for sec in res.sections)
    no_onset_secs = [sec for sec in res.sections if "no_onsets" in sec.flags]
    assert len(no_onset_secs) >= 1
    assert all(sec.mae_ms is None for sec in no_onset_secs)


def test_issue4_partial_ref_range_preserves_original_bar_numbers(tmp_path: Path) -> None:
    """Issue #4: Slicing by ref_bar_start..ref_bar_end keeps full-track bar numbers (e.g. 5..12)."""
    sr = DEFAULT_CONFIG.sr
    y_ref, y_perf, _ = generate_type_a(bpm=120.0, n_bars=16, subdivision=2, global_r=1.0, seed=401)
    ref_path = tmp_path / "full_ref.wav"
    perf_path = tmp_path / "full_perf.wav"
    sf.write(str(ref_path), y_ref, sr)
    sf.write(str(perf_path), y_perf, sr)

    _, _, full_bars = preview_reference_bars(ref_path, DEFAULT_CONFIG)
    assert len(full_bars) >= 12
    bar5 = next(b for b in full_bars if b.bar == 5)
    bar12 = next(b for b in full_bars if b.bar == 12)

    res_by_bar = analyze(
        ref_path,
        perf_path,
        ref_bar_start=5,
        ref_bar_end=12,
        perf_start=bar5.ref_start,
        perf_end=bar12.ref_end,
    )
    assert res_by_bar.bars[0].bar == 5
    assert res_by_bar.bars[-1].bar == 12
    assert res_by_bar.bars[0].ref_start == pytest.approx(0.0, abs=0.05)
    assert res_by_bar.sections[0].bar_start == 5
    assert res_by_bar.events
    assert all(5 <= ev.bar <= 12 for ev in res_by_bar.events)

    # Same behavior when specifying seconds directly instead of bar numbers
    res_by_sec = analyze(
        ref_path,
        perf_path,
        ref_start=bar5.ref_start,
        ref_end=bar12.ref_end,
        perf_start=bar5.ref_start,
        perf_end=bar12.ref_end,
    )
    assert res_by_sec.bars[0].bar == 5
    assert res_by_sec.bars[-1].bar == 12


def test_issue4_preview_bars_supports_time_sig_bpm_override_and_bar1(tmp_path: Path) -> None:
    """Issue #4: preview_reference_bars respects beats_per_bar, bpm_override, and bar1_start_sec."""
    sr = DEFAULT_CONFIG.sr
    y_ref, _, _ = generate_type_a(bpm=120.0, n_bars=12, subdivision=1, global_r=1.0, seed=402)
    ref_path = tmp_path / "preview_ref.wav"
    sf.write(str(ref_path), y_ref, sr)

    cfg_3_4 = DEFAULT_CONFIG.with_overrides(beats_per_bar=3)
    _, bpm_val, bars_3_4 = preview_reference_bars(
        ref_path,
        cfg_3_4,
        bpm_override=120.0,
        bar1_start_sec=2.0,
    )
    assert bpm_val == pytest.approx(120.0)
    assert bars_3_4[0].bar == 1
    assert bars_3_4[0].ref_start >= 1.7
    # 3 beats at 120 BPM = ~1.5s per bar (vs 2.0s in 4/4)
    assert (bars_3_4[0].ref_end - bars_3_4[0].ref_start) == pytest.approx(1.5, abs=0.25)


def test_issue3_bidirectional_subseq_handles_ref_midi_intro(tmp_path: Path) -> None:
    """Issue #3: use_subseq=True trims ref-only intro even when ref > perf."""
    sr = DEFAULT_CONFIG.sr
    y_main, _, _ = generate_type_a(bpm=120.0, n_bars=12, subdivision=2, global_r=1.0, seed=301)
    t_intro = np.linspace(0.0, 6.0, int(6.0 * sr), endpoint=False, dtype=np.float32)
    y_intro = (0.35 * np.sin(2.0 * np.pi * 329.63 * t_intro)).astype(np.float32)
    y_ref = np.concatenate([y_intro, y_main])

    ref_path = tmp_path / "ref_with_intro.wav"
    perf_path = tmp_path / "perf_main.wav"
    sf.write(str(ref_path), y_ref, sr)
    sf.write(str(perf_path), y_main, sr)

    res = analyze(ref_path, perf_path, use_subseq=True)
    assert "subseq_fallback_ref_longer_than_perf" not in res.warnings
    assert any(d.kind == "ref_only" for d in res.arrangement_diffs)
    assert res.summary.coverage > 0.9
    assert res.summary.mae_ms is not None and res.summary.mae_ms < 10.0


def test_issue3_middle_perf_only_solo_detected_and_excluded(tmp_path: Path) -> None:
    """Issue #3: Middle perf-only insertion is detected and does not corrupt tempo/delta."""
    sr = DEFAULT_CONFIG.sr
    y_p1, _, _ = generate_type_a(bpm=120.0, n_bars=8, subdivision=2, global_r=1.0, seed=302)
    y_p2, _, _ = generate_type_a(bpm=120.0, n_bars=8, subdivision=2, global_r=1.0, seed=303)
    t_solo = np.linspace(0.0, 6.0, int(6.0 * sr), endpoint=False, dtype=np.float32)
    y_solo = (
        0.35
        * np.sin(2.0 * np.pi * 554.37 * t_solo)
        * (0.5 + 0.5 * np.sin(2.0 * np.pi * 3.0 * t_solo))
    ).astype(np.float32)

    y_ref = np.concatenate([y_p1, y_p2])
    y_perf = np.concatenate([y_p1, y_solo, y_p2])

    ref_path = tmp_path / "ref_no_solo.wav"
    perf_path = tmp_path / "perf_with_solo.wav"
    sf.write(str(ref_path), y_ref, sr)
    sf.write(str(perf_path), y_perf, sr)

    res = analyze(ref_path, perf_path)
    perf_only = [d for d in res.arrangement_diffs if d.kind == "perf_only"]
    assert len(perf_only) >= 1
    assert res.summary.tempo_dev_pct is not None
    assert abs(res.summary.tempo_dev_pct) < 2.0
    assert res.summary.mae_ms is not None and res.summary.mae_ms < 10.0


def test_issue3_detect_fadeout_and_manual_exclude_ranges(tmp_path: Path) -> None:
    """Issue #3: Fadeout detection and multi-range exclude_ref_ranges exclusion."""
    sr = DEFAULT_CONFIG.sr
    y_base, _, _ = generate_type_a(bpm=120.0, n_bars=10, subdivision=2, global_r=1.0, seed=304)
    # Apply smooth -24 dB fadeout over the last 5 seconds
    n_fade = int(5.0 * sr)
    env = np.ones(len(y_base), dtype=np.float32)
    env[-n_fade:] = np.geomspace(1.0, 0.05, n_fade, dtype=np.float32)
    y_faded = (y_base * env).astype(np.float32)

    fade_start = detect_fadeout(y_faded, sr, min_drop_db=DEFAULT_CONFIG.fadeout_min_drop_db)
    assert fade_start is not None
    assert 12.0 <= fade_start <= 17.5

    ref_path = tmp_path / "faded_ref.wav"
    sf.write(str(ref_path), y_faded, sr)

    res_full = analyze(ref_path, ref_path)
    assert res_full.meta.fadeout_ref_sec is not None

    res_excl = analyze(ref_path, ref_path, exclude_ref_ranges=[(4.0, 10.0)])
    assert res_excl.summary.n_ref_onsets < res_full.summary.n_ref_onsets
    assert any("arrangement_diff" in sec.flags for sec in res_excl.sections)
