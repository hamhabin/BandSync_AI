"""SPEC.md §11 T8: 1:1 matching & strict monotonicity under dense 16th-note hi-hats."""

from __future__ import annotations

from pathlib import Path

import numpy as np

from engine.pipeline import analyze
from synth.generate import generate_type_a, save_synth_pair


def test_t8_dense_16th_note_one_to_one_and_monotonic(tmp_path: Path) -> None:
    """T8: 16th-note hi-hat dense pattern -> no duplicate perf onset, strictly monotonic t_perf."""
    rng = np.random.default_rng(81)
    # 8 bars * 4 beats * 4 (16th notes) = 128 dense hits with small random jitter (±15ms)
    n_hits = 8 * 4 * 4
    jitter = {i: float(rng.uniform(-15.0, 15.0)) for i in range(n_hits)}

    y_ref, y_perf, truth = generate_type_a(
        bpm=120.0,
        n_bars=8,
        subdivision=4,
        global_r=1.02,
        hit_shifts_ms=jitter,
        seed=81,
    )
    ref_path, perf_path, _ = save_synth_pair(tmp_path, y_ref, y_perf, truth, prefix="t8")
    res = analyze(ref_path, perf_path)

    assert len(res.events) > 50, f"Expected dense matches, got only {len(res.events)}"

    t_refs = [e.t_ref for e in res.events]
    t_perfs = [e.t_perf for e in res.events]

    # 1:1 uniqueness — no reference or performance onset matched more than once
    assert len(set(t_refs)) == len(t_refs), "Duplicate reference onset detected!"
    assert len(set(t_perfs)) == len(t_perfs), "Duplicate performance onset detected!"

    # Strict monotonic increase in both t_ref and t_perf
    assert all(t_refs[i] > t_refs[i - 1] for i in range(1, len(t_refs))), "t_ref not strictly inc"
    assert all(t_perfs[i] > t_perfs[i - 1] for i in range(1, len(t_perfs))), (
        "t_perf not strictly increasing"
    )
