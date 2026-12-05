"""SPEC.md §11 Robustness & Count-In Verification Gates: T6, T7."""

from __future__ import annotations

from pathlib import Path

import soundfile as sf

from engine.config import DEFAULT_CONFIG
from engine.pipeline import analyze
from synth.generate import apply_perturbations, generate_type_a


def test_t6_count_in_with_perf_start_and_subseq(tmp_path: Path) -> None:
    """T6: T2 + 2s leading silence + 4-beat stick count-in passes T2 via perf_start and subseq."""
    sr = DEFAULT_CONFIG.sr
    y_ref, y_perf_clean, _ = generate_type_a(
        bpm=120.0, n_bars=16, subdivision=2, global_r=1.05, seed=61
    )
    y_perf_ci, pmeta = apply_perturbations(
        y_perf_clean,
        sr=sr,
        leading_silence_sec=2.0,
        count_in_beats=4,
        count_in_bpm=120.0,
        seed=62,
    )

    ref_path = tmp_path / "t6_ref.wav"
    perf_path = tmp_path / "t6_perf.wav"
    sf.write(str(ref_path), y_ref, sr)
    sf.write(str(perf_path), y_perf_ci, sr)

    expected_dev = (1.0 / 1.05 - 1.0) * 100.0

    # Mode 1: explicit perf_start skipping silence + count-in
    res_manual = analyze(
        ref_path,
        perf_path,
        perf_start=pmeta["perf_content_start_sec"],
    )
    assert res_manual.summary.tempo_dev_pct is not None
    assert res_manual.summary.mae_ms is not None
    assert abs(res_manual.summary.tempo_dev_pct - expected_dev) <= 0.5
    assert res_manual.summary.mae_ms < 10.0
    assert res_manual.summary.coverage > 0.9

    # Mode 2: automatic Subsequence DTW (use_subseq=True)
    res_subseq = analyze(ref_path, perf_path, use_subseq=True)
    assert res_subseq.summary.tempo_dev_pct is not None
    assert res_subseq.summary.mae_ms is not None
    assert abs(res_subseq.summary.tempo_dev_pct - expected_dev) <= 0.5, (
        f"T6(subseq) tempo_dev={res_subseq.summary.tempo_dev_pct:.2f}% vs {expected_dev:.2f}%"
    )
    assert res_subseq.summary.mae_ms < 10.0, f"T6(subseq) MAE={res_subseq.summary.mae_ms:.2f}ms"
    assert res_subseq.summary.coverage > 0.9, f"T6(subseq) cov={res_subseq.summary.coverage:.3f}"


def test_t7_robustness_perturbations(tmp_path: Path) -> None:
    """T7: T2 + each perturbation -> |MAE delta| < 5ms, |tempo_dev delta| < 0.5%p vs clean."""
    sr = DEFAULT_CONFIG.sr
    y_ref, y_perf_clean, _ = generate_type_a(
        bpm=120.0, n_bars=16, subdivision=2, global_r=1.05, seed=71
    )
    ref_path = tmp_path / "t7_ref.wav"
    clean_path = tmp_path / "t7_clean.wav"
    sf.write(str(ref_path), y_ref, sr)
    sf.write(str(clean_path), y_perf_clean, sr)

    base = analyze(ref_path, clean_path)
    assert base.summary.mae_ms is not None
    assert base.summary.tempo_dev_pct is not None

    cases = [
        ("gain_minus12db", {"gain_db": -12.0}, False),
        ("noise_snr30db", {"snr_db": 30.0}, False),
        ("leading_silence_2s", {"leading_silence_sec": 2.0}, False),
        ("stick_countin_4", {"count_in_beats": 4, "count_in_bpm": 120.0}, True),
    ]

    for name, kwargs, use_subseq in cases:
        y_pert, _ = apply_perturbations(y_perf_clean, sr=sr, seed=77, **kwargs)
        p_path = tmp_path / f"t7_{name}.wav"
        sf.write(str(p_path), y_pert, sr)

        res = analyze(ref_path, p_path, use_subseq=use_subseq)
        assert res.summary.mae_ms is not None
        assert res.summary.tempo_dev_pct is not None

        mae_diff = abs(res.summary.mae_ms - base.summary.mae_ms)
        tempo_diff = abs(res.summary.tempo_dev_pct - base.summary.tempo_dev_pct)
        assert mae_diff < 5.0, f"T7[{name}] MAE diff={mae_diff:.2f}ms >= 5ms"
        assert tempo_diff < 0.5, f"T7[{name}] tempo_dev diff={tempo_diff:.3f}%p >= 0.5%p"
