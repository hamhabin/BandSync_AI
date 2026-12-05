"""SPEC.md §11 Core Verification Gates: T1, T2 (Type A & B), T3, T4, T5."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import soundfile as sf

from engine.config import DEFAULT_CONFIG
from engine.pipeline import analyze
from synth.generate import generate_type_a, generate_type_b, save_synth_pair


def _write_wav(path: Path, y: np.ndarray, sr: int = 22050) -> Path:
    sf.write(str(path), y, sr)
    return path


def test_t1_identical_audio(tmp_path: Path) -> None:
    """T1: ref vs ref -> MAE(delta) < 5ms, coverage > 0.95, |tempo_dev| < 0.5%."""
    y_ref, _, _ = generate_type_a(bpm=120.0, n_bars=16, subdivision=2, global_r=1.0, seed=11)
    ref_path = _write_wav(tmp_path / "t1_ref.wav", y_ref)

    res = analyze(ref_path, ref_path)
    assert res.summary.mae_ms is not None
    assert res.summary.tempo_dev_pct is not None
    assert res.summary.mae_ms < 5.0, f"T1 MAE={res.summary.mae_ms:.2f}ms"
    assert res.summary.coverage > 0.95, f"T1 coverage={res.summary.coverage:.3f}"
    assert abs(res.summary.tempo_dev_pct) < 0.5, f"T1 tempo_dev={res.summary.tempo_dev_pct:.3f}%"


def test_t2_global_tempo_type_a(tmp_path: Path) -> None:
    """T2 (Type A, r=1.05): tempo_dev = -4.76% ± 0.5%p, MAE < 10ms, coverage > 0.9."""
    y_ref, y_perf, truth = generate_type_a(
        bpm=120.0, n_bars=16, subdivision=2, global_r=1.05, seed=21
    )
    ref_path, perf_path, _ = save_synth_pair(tmp_path, y_ref, y_perf, truth, prefix="t2a")

    res = analyze(ref_path, perf_path)
    expected_dev = (1.0 / 1.05 - 1.0) * 100.0  # -4.7619%
    assert res.summary.tempo_dev_pct is not None
    assert res.summary.mae_ms is not None
    assert abs(res.summary.tempo_dev_pct - expected_dev) <= 0.5, (
        f"T2A tempo_dev={res.summary.tempo_dev_pct:.3f}% vs {expected_dev:.3f}%"
    )
    assert res.summary.mae_ms < 10.0, f"T2A MAE={res.summary.mae_ms:.2f}ms"
    assert res.summary.coverage > 0.9, f"T2A coverage={res.summary.coverage:.3f}"


def test_t2_global_tempo_type_b(tmp_path: Path) -> None:
    """T2 (Type B, time_stretch rate=1/1.05): tempo_dev = -4.76% ± 0.5%p, MAE < 10ms, cov > 0.9."""
    y_ref, _, _ = generate_type_a(bpm=120.0, n_bars=16, subdivision=1, global_r=1.0, seed=22)
    y_perf, truth_b = generate_type_b(y_ref, sr=DEFAULT_CONFIG.sr, global_r=1.05)
    ref_path, perf_path, _ = save_synth_pair(tmp_path, y_ref, y_perf, truth_b, prefix="t2b")

    res = analyze(ref_path, perf_path)
    expected_dev = (1.0 / 1.05 - 1.0) * 100.0
    assert res.summary.tempo_dev_pct is not None
    assert res.summary.mae_ms is not None
    assert abs(res.summary.tempo_dev_pct - expected_dev) <= 0.5, (
        f"T2B tempo_dev={res.summary.tempo_dev_pct:.3f}% vs {expected_dev:.3f}%"
    )
    assert res.summary.mae_ms < 10.0, f"T2B MAE={res.summary.mae_ms:.2f}ms"
    assert res.summary.coverage > 0.9, f"T2B coverage={res.summary.coverage:.3f}"


def test_t3_section_tempo_change(tmp_path: Path) -> None:
    """T3 (Type A, bars 1-8 r=1.00, bars 9-16 r=1.10): window tempo_dev within ±1%p."""
    y_ref, y_perf, truth = generate_type_a(
        bpm=120.0,
        n_bars=16,
        subdivision=2,
        section_rates=[(1, 8, 1.00), (9, 16, 1.10)],
        seed=31,
    )
    ref_path, perf_path, _ = save_synth_pair(tmp_path, y_ref, y_perf, truth, prefix="t3")
    res = analyze(ref_path, perf_path)

    # Pure windows strictly inside section 1 (bars 1-8) and section 2 (bars 9-16)
    expected_s1 = 0.0
    expected_s2 = (1.0 / 1.10 - 1.0) * 100.0  # -9.0909%

    s1_windows = [tp for tp in res.tempo if tp.bar_end <= 8 and tp.tempo_dev_pct is not None]
    s2_windows = [tp for tp in res.tempo if tp.bar_start >= 9 and tp.tempo_dev_pct is not None]

    assert len(s1_windows) >= 4, f"Expected >=4 section-1 windows, got {len(s1_windows)}"
    assert len(s2_windows) >= 4, f"Expected >=4 section-2 windows, got {len(s2_windows)}"

    for tp in s1_windows:
        assert abs(tp.tempo_dev_pct - expected_s1) <= 1.0, (
            f"T3 S1 bars {tp.bar_start}-{tp.bar_end}: {tp.tempo_dev_pct:.2f}% vs {expected_s1:.2f}%"
        )
    for tp in s2_windows:
        assert abs(tp.tempo_dev_pct - expected_s2) <= 1.0, (
            f"T3 S2 bars {tp.bar_start}-{tp.bar_end}: {tp.tempo_dev_pct:.2f}% vs {expected_s2:.2f}%"
        )


def test_t4_individual_hit_shifts(tmp_path: Path) -> None:
    """T4 (Type A, 10 shifted hits ±40ms): shifted delta within ±10ms, unshifted |delta| < 10ms."""
    # 16 bars * 4 quarter-note beats = 64 hits; shift 10 well-spaced interior hits
    shift_indices = [8, 13, 18, 23, 28, 33, 38, 43, 48, 53]
    hit_shifts = {idx: (40.0 if i % 2 == 0 else -40.0) for i, idx in enumerate(shift_indices)}

    y_ref, y_perf, truth = generate_type_a(
        bpm=120.0,
        n_bars=16,
        subdivision=1,
        global_r=1.0,
        hit_shifts_ms=hit_shifts,
        seed=41,
    )
    ref_path, perf_path, _ = save_synth_pair(tmp_path, y_ref, y_perf, truth, prefix="t4")
    res = analyze(ref_path, perf_path)

    assert res.summary.coverage > 0.9, f"T4 coverage={res.summary.coverage:.3f}"

    # Offset between raw truth t_ref and analysis-local t_ref (due to librosa.effects.trim)
    ref_offset = res.meta.ref.range[0]
    shifted_event_ids: set[int] = set()

    for truth_ev in truth.events:
        if truth_ev.index not in hit_shifts:
            continue
        nearest = min(res.events, key=lambda e: abs((e.t_ref + ref_offset) - truth_ev.t_ref))
        assert abs((nearest.t_ref + ref_offset) - truth_ev.t_ref) <= 0.025, (
            f"T4 shifted hit #{truth_ev.index} not matched within 25ms"
        )
        expected = hit_shifts[truth_ev.index]
        assert abs(nearest.delta_ms - expected) <= 10.0, (
            f"T4 shifted hit #{truth_ev.index}: delta={nearest.delta_ms:.2f}ms vs {expected}ms"
        )
        shifted_event_ids.add(nearest.i)

    assert len(shifted_event_ids) == len(hit_shifts), (
        f"Only matched {len(shifted_event_ids)}/{len(hit_shifts)} shifted hits"
    )

    # Every non-shifted matched event (including any potential false positives) must have |delta|<10
    unshifted_events = [e for e in res.events if e.i not in shifted_event_ids]
    assert len(unshifted_events) >= 50, f"Expected >=50 unshifted, got {len(unshifted_events)}"
    for ev in unshifted_events:
        assert abs(ev.delta_ms) < 10.0, (
            f"T4 unshifted event i={ev.i} (t_ref={ev.t_ref:.3f}s): |delta|={abs(ev.delta_ms):.2f}ms"
        )


def test_t5_boundary_padding_reflect_vs_odd(tmp_path: Path) -> None:
    """T5 (Type A, r=1.05): edge 2-bar MAE < 15ms with default 'odd' vs 'reflect' comparison."""
    y_ref, y_perf, truth = generate_type_a(
        bpm=120.0, n_bars=16, subdivision=2, global_r=1.05, seed=51
    )
    ref_path, perf_path, _ = save_synth_pair(tmp_path, y_ref, y_perf, truth, prefix="t5")

    def edge_mae(pad_mode: str | None) -> float:
        cfg = (
            DEFAULT_CONFIG
            if pad_mode is None
            else DEFAULT_CONFIG.with_overrides(trend_pad_mode=pad_mode)
        )
        res = analyze(ref_path, perf_path, config=cfg)
        max_bar = max(b.bar for b in res.bars)
        edge_deltas = [abs(e.delta_ms) for e in res.events if e.bar <= 2 or e.bar >= max_bar - 1]
        assert len(edge_deltas) > 0
        return float(np.mean(edge_deltas))

    mae_default = edge_mae(None)  # default is 'odd'
    mae_reflect = edge_mae("reflect")
    print(f"\n[T5 Boundary MAE] default(odd)={mae_default:.2f}ms | reflect={mae_reflect:.2f}ms")

    assert mae_default < 15.0, f"T5(default=odd) edge MAE={mae_default:.2f}ms >= 15ms"
