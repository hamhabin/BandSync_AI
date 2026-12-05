"""SPEC.md §12 Experiment 3: Deviation Analysis Performance (Synthetic Type A & B, T1-T5).

Runs synthetic ground-truth benchmarks and archives CSV tables + PNG plots in
`experiments/results/`.
"""

from __future__ import annotations

import json
import tempfile
from pathlib import Path
from typing import Any

import matplotlib
import numpy as np
import pandas as pd
import soundfile as sf

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

from engine.config import DEFAULT_CONFIG  # noqa: E402
from engine.pipeline import analyze  # noqa: E402
from synth.generate import generate_type_a, generate_type_b, save_synth_pair  # noqa: E402

RESULTS_DIR = Path(__file__).resolve().parent / "results"


def _setup_plot_style() -> None:
    plt.rcParams.update(
        {
            "figure.dpi": 150,
            "savefig.dpi": 150,
            "axes.spines.top": False,
            "axes.spines.right": False,
            "axes.grid": True,
            "grid.alpha": 0.25,
            "grid.linestyle": "--",
            "font.size": 10,
            "axes.titlesize": 12,
            "axes.labelsize": 10,
            "legend.fontsize": 9,
        }
    )


def _edge_mae(res: Any) -> float:
    max_bar = max(b.bar for b in res.bars)
    edge_deltas = [abs(e.delta_ms) for e in res.events if e.bar <= 2 or e.bar >= max_bar - 1]
    return float(np.mean(edge_deltas))


def _plot_t3_tempo(res_t3: Any, out_path: Path) -> None:
    _setup_plot_style()
    valid = [tp for tp in res_t3.tempo if tp.tempo_dev_pct is not None]
    centers = [tp.ref_center_sec for tp in valid]
    devs = [tp.tempo_dev_pct for tp in valid]
    bar_labels = [f"{tp.bar_start}-{tp.bar_end}" for tp in valid]

    # Reference time of bar 8/9 boundary
    bar8_end = next((b.ref_end for b in res_t3.bars if b.bar == 8), 16.0)
    t_min = 0.0
    t_max = res_t3.bars[-1].ref_end if res_t3.bars else max(centers) + 2.0
    expected_s2 = (1.0 / 1.10 - 1.0) * 100.0  # -9.09%

    fig, ax = plt.subplots(figsize=(9.5, 4.6))

    # Ground-truth step curve
    ax.plot(
        [t_min, bar8_end, bar8_end, t_max],
        [0.0, 0.0, expected_s2, expected_s2],
        color="#1f2937",
        linestyle="--",
        linewidth=1.8,
        label="Ground Truth (Bars 1-8: 0.0%, Bars 9-16: -9.09%)",
        zorder=2,
    )

    # Measured tempo curve
    ax.plot(
        centers,
        devs,
        marker="o",
        markersize=6,
        linewidth=2.2,
        color="#2563eb",
        label="Measured Tempo Deviation (%)",
        zorder=4,
    )

    # SPEC reference lines: 0% baseline and +/-flag_tempo_pct (5%)
    flag_pct = DEFAULT_CONFIG.flag_tempo_pct
    ax.axhline(0.0, color="#6b7280", linewidth=1.0, zorder=1)
    ax.axhline(
        flag_pct,
        color="#dc2626",
        linestyle=":",
        linewidth=1.4,
        label=f"Flag Threshold (±{flag_pct:.0f}%)",
        zorder=1,
    )
    ax.axhline(-flag_pct, color="#dc2626", linestyle=":", linewidth=1.4, zorder=1)

    # Transition marker
    ax.axvline(bar8_end, color="#f59e0b", linestyle="-.", linewidth=1.2, alpha=0.85, zorder=1)
    ax.text(
        bar8_end + 0.35,
        2.6,
        "Bar 9 transition\n(r: 1.00 → 1.10)",
        fontsize=8.5,
        color="#b45309",
        bbox={"boxstyle": "round,pad=0.25", "facecolor": "#fef3c7", "edgecolor": "#f59e0b"},
    )

    # Annotate bar window ranges on alternating points for readability
    for i, (cx, cy, lbl) in enumerate(zip(centers, devs, bar_labels, strict=True)):
        if i % 2 == 0 or i == len(centers) - 1:
            if abs(cx - bar8_end) < 0.8:
                offset_x, offset_y = -20, -14
            else:
                offset_x, offset_y = 0, (8 if cy > -5.0 else -14)
            ax.annotate(
                f"B{lbl}",
                (cx, cy),
                textcoords="offset points",
                xytext=(offset_x, offset_y),
                ha="center",
                fontsize=7.5,
                color="#1e3a8a",
            )

    ax.set_title("Exp 3 (T3): Section Tempo Change — Bars 1-8 (r=1.00) vs Bars 9-16 (r=1.10)")
    ax.set_xlabel("Reference Time (sec)")
    ax.set_ylabel("Tempo Deviation (%)  [+ faster / - slower]")
    ax.set_xlim(t_min, t_max)
    ax.set_ylim(-13.0, 7.5)
    ax.legend(loc="lower left", frameon=True, facecolor="white", framealpha=0.92)

    fig.tight_layout()
    fig.savefig(out_path)
    plt.close(fig)


def _plot_t4_timing(
    res_t4: Any,
    hit_rows: list[dict[str, Any]],
    mae_shifted_err: float,
    out_path: Path,
) -> None:
    _setup_plot_style()
    flag_ms = DEFAULT_CONFIG.flag_delta_ms

    unshifted = [r for r in hit_rows if not r["is_shifted"]]
    shifted = [r for r in hit_rows if r["is_shifted"]]

    fig, ax = plt.subplots(figsize=(9.5, 4.8))

    # Flagged section shading (if any)
    bar_map = {b.bar: (b.ref_start, b.ref_end) for b in res_t4.bars}
    shaded_added = False
    for sec in res_t4.sections:
        if "timing" in sec.flags and sec.bar_start in bar_map and sec.bar_end in bar_map:
            x0 = bar_map[sec.bar_start][0]
            x1 = bar_map[sec.bar_end][1]
            ax.axvspan(
                x0,
                x1,
                color="#fee2e2",
                alpha=0.45,
                label="Flagged Timing Section" if not shaded_added else None,
                zorder=0,
            )
            shaded_added = True

    # Reference lines
    ax.axhline(0.0, color="#6b7280", linewidth=1.0, zorder=1)
    ax.axhline(
        flag_ms,
        color="#dc2626",
        linestyle=":",
        linewidth=1.4,
        label=f"Flag Threshold (±{flag_ms:.0f} ms)",
        zorder=1,
    )
    ax.axhline(-flag_ms, color="#dc2626", linestyle=":", linewidth=1.4, zorder=1)
    ax.axhline(40.0, color="#16a34a", linestyle="--", linewidth=1.0, alpha=0.5, zorder=1)
    ax.axhline(-40.0, color="#16a34a", linestyle="--", linewidth=1.0, alpha=0.5, zorder=1)

    # Unshifted hits
    ax.scatter(
        [r["t_ref_sec"] for r in unshifted],
        [r["measured_delta_ms"] for r in unshifted],
        s=28,
        color="#64748b",
        alpha=0.75,
        label=f"Unshifted Hits (n={len(unshifted)}, max |δ|="
        f"{max(abs(r['measured_delta_ms']) for r in unshifted):.2f} ms)",
        zorder=3,
    )

    # Ground-truth shifted targets
    ax.scatter(
        [r["t_ref_sec"] for r in shifted],
        [r["expected_delta_ms"] for r in shifted],
        s=85,
        facecolors="none",
        edgecolors="#16a34a",
        linewidths=1.8,
        marker="o",
        label="Ground Truth Shifted Hits (±40 ms)",
        zorder=4,
    )

    # Measured shifted hits
    ax.scatter(
        [r["t_ref_sec"] for r in shifted],
        [r["measured_delta_ms"] for r in shifted],
        s=52,
        color="#dc2626",
        marker="x",
        linewidths=2.0,
        label=f"Measured Shifted Hits (n={len(shifted)}, MAE={mae_shifted_err:.2f} ms)",
        zorder=5,
    )

    ax.set_title("Exp 3 (T4): Individual Hit Timing Shifts (±40 ms) — Measured δ vs Ground Truth")
    ax.set_xlabel("Reference Time (sec)")
    ax.set_ylabel("Timing Deviation δ (ms)  [+ late / - early]")
    ax.set_ylim(-62.0, 62.0)
    ax.legend(loc="upper right", frameon=True, facecolor="white", framealpha=0.92, ncol=2)

    fig.tight_layout()
    fig.savefig(out_path)
    plt.close(fig)


def _plot_t5_boundary(res_odd: Any, res_reflect: Any, out_path: Path) -> None:
    _setup_plot_style()
    max_bar = max(b.bar for b in res_odd.bars)
    bar2_end = next(b.ref_end for b in res_odd.bars if b.bar == 2)
    bar_tail_start = next(b.ref_start for b in res_odd.bars if b.bar == max_bar - 1)
    t_end = res_odd.bars[-1].ref_end

    mae_odd_edge = _edge_mae(res_odd)
    mae_ref_edge = _edge_mae(res_reflect)

    fig, (ax1, ax2) = plt.subplots(
        1, 2, figsize=(10.5, 4.4), gridspec_kw={"width_ratios": [2.6, 1.1]}
    )

    # Left panel: delta_ms over time comparing odd vs reflect
    ax1.axvspan(
        0.0, bar2_end, color="#fef3c7", alpha=0.55, label="Boundary Zone (First/Last 2 Bars)"
    )
    ax1.axvspan(bar_tail_start, t_end, color="#fef3c7", alpha=0.55)
    ax1.axhline(0.0, color="#6b7280", linewidth=1.0)
    ax1.axhline(
        15.0, color="#dc2626", linestyle=":", linewidth=1.3, label="T5 Edge MAE Limit (15 ms)"
    )
    ax1.axhline(-15.0, color="#dc2626", linestyle=":", linewidth=1.3)

    ax1.plot(
        [e.t_ref for e in res_reflect.events],
        [e.delta_ms for e in res_reflect.events],
        color="#ef4444",
        linewidth=1.6,
        alpha=0.85,
        marker="s",
        markersize=3.2,
        label=f'trend_pad_mode="reflect" (edge MAE={mae_ref_edge:.2f} ms)',
    )
    ax1.plot(
        [e.t_ref for e in res_odd.events],
        [e.delta_ms for e in res_odd.events],
        color="#2563eb",
        linewidth=1.8,
        marker="o",
        markersize=3.2,
        label=f'trend_pad_mode="odd" [default] (edge MAE={mae_odd_edge:.2f} ms)',
    )

    max_abs_y = max(
        max(abs(e.delta_ms) for e in res_reflect.events),
        max(abs(e.delta_ms) for e in res_odd.events),
        20.0,
    )
    y_lim = float(np.ceil(max_abs_y * 1.15 / 10.0) * 10.0)

    ax1.set_title("Exp 3 (T5): Boundary Padding Effect (r=1.05)")
    ax1.set_xlabel("Reference Time (sec)")
    ax1.set_ylabel("Timing Deviation δ (ms)")
    ax1.set_xlim(0.0, t_end)
    ax1.set_ylim(-y_lim, y_lim)
    ax1.legend(loc="lower right", frameon=True, facecolor="white", framealpha=0.92, fontsize=8.2)

    # Right panel: Edge MAE vs Full MAE bar comparison
    labels = ["Edge 2-Bar\nMAE", "Full Track\nMAE"]
    x = np.arange(len(labels))
    w = 0.34
    odd_vals = [mae_odd_edge, float(res_odd.summary.mae_ms)]
    ref_vals = [mae_ref_edge, float(res_reflect.summary.mae_ms)]

    bars_ref = ax2.bar(x - w / 2, ref_vals, w, color="#ef4444", alpha=0.85, label="reflect")
    bars_odd = ax2.bar(x + w / 2, odd_vals, w, color="#2563eb", alpha=0.9, label="odd (default)")
    ax2.axhline(15.0, color="#dc2626", linestyle=":", linewidth=1.3, label="T5 Limit (15 ms)")

    for bar in list(bars_ref) + list(bars_odd):
        h = bar.get_height()
        ax2.annotate(
            f"{h:.2f}",
            (bar.get_x() + bar.get_width() / 2, h),
            textcoords="offset points",
            xytext=(0, 4),
            ha="center",
            fontsize=8.5,
            fontweight="bold",
        )

    ax2.set_title("Boundary Bias Summary")
    ax2.set_xticks(x)
    ax2.set_xticklabels(labels)
    ax2.set_ylabel("MAE (ms)")
    ax2.set_ylim(0, max(ref_vals) * 1.28)
    ax2.legend(loc="upper right", frameon=True, facecolor="white", fontsize=8.2)

    fig.tight_layout()
    fig.savefig(out_path)
    plt.close(fig)


def run_exp3(results_dir: Path = RESULTS_DIR) -> dict[str, Any]:
    """Run SPEC §12 Experiment 3 (T1-T5 synthetic deviation benchmarks)."""
    results_dir.mkdir(parents=True, exist_ok=True)
    sr = DEFAULT_CONFIG.sr
    summary_rows: list[dict[str, Any]] = []
    t3_window_rows: list[dict[str, Any]] = []
    t4_hit_rows: list[dict[str, Any]] = []

    with tempfile.TemporaryDirectory(prefix="bandsync_exp3_") as tmp_str:
        tmp = Path(tmp_str)

        # --- T1: Identical Audio (ref vs ref) ---
        y_t1, _, _ = generate_type_a(bpm=120.0, n_bars=16, subdivision=2, global_r=1.0, seed=11)
        p_t1 = tmp / "t1_ref.wav"
        sf.write(str(p_t1), y_t1, sr)
        res_t1 = analyze(p_t1, p_t1)
        summary_rows.append(
            {
                "case_id": "T1_identical",
                "synth_type": "A",
                "condition": "ref vs ref (r=1.00)",
                "expected_tempo_dev_pct": 0.0,
                "measured_tempo_dev_pct": round(float(res_t1.summary.tempo_dev_pct), 3),
                "tempo_err_pctp": round(abs(float(res_t1.summary.tempo_dev_pct)), 3),
                "mae_ms": round(float(res_t1.summary.mae_ms), 3),
                "rmse_ms": round(float(res_t1.summary.rmse_ms), 3),
                "sd_ms": round(float(res_t1.summary.sd_ms), 3),
                "coverage": round(float(res_t1.summary.coverage), 4),
                "extra_metric": "baseline_identity",
                "gate_pass": (
                    float(res_t1.summary.mae_ms) < 5.0
                    and float(res_t1.summary.coverage) > 0.95
                    and abs(float(res_t1.summary.tempo_dev_pct)) < 0.5
                ),
            }
        )

        # --- T2A: Global Tempo Type A (r=1.05) ---
        expected_105 = (1.0 / 1.05 - 1.0) * 100.0
        y_ref_2a, y_perf_2a, truth_2a = generate_type_a(
            bpm=120.0, n_bars=16, subdivision=2, global_r=1.05, seed=21
        )
        p_ref_2a, p_perf_2a, _ = save_synth_pair(tmp, y_ref_2a, y_perf_2a, truth_2a, prefix="t2a")
        res_2a = analyze(p_ref_2a, p_perf_2a)
        err_2a = abs(float(res_2a.summary.tempo_dev_pct) - expected_105)
        summary_rows.append(
            {
                "case_id": "T2A_global_tempo",
                "synth_type": "A",
                "condition": "global r=1.05 (-4.76%)",
                "expected_tempo_dev_pct": round(expected_105, 3),
                "measured_tempo_dev_pct": round(float(res_2a.summary.tempo_dev_pct), 3),
                "tempo_err_pctp": round(err_2a, 3),
                "mae_ms": round(float(res_2a.summary.mae_ms), 3),
                "rmse_ms": round(float(res_2a.summary.rmse_ms), 3),
                "sd_ms": round(float(res_2a.summary.sd_ms), 3),
                "coverage": round(float(res_2a.summary.coverage), 4),
                "extra_metric": (
                    f"n_matched={res_2a.summary.n_matched}/{res_2a.summary.n_ref_onsets}"
                ),
                "gate_pass": (
                    err_2a <= 0.5
                    and float(res_2a.summary.mae_ms) < 10.0
                    and float(res_2a.summary.coverage) > 0.9
                ),
            }
        )

        # --- T2B: Global Tempo Type B (time_stretch rate=1/1.05) ---
        y_ref_2b, _, _ = generate_type_a(bpm=120.0, n_bars=16, subdivision=1, global_r=1.0, seed=22)
        y_perf_2b, truth_2b = generate_type_b(y_ref_2b, sr=sr, global_r=1.05)
        p_ref_2b, p_perf_2b, _ = save_synth_pair(tmp, y_ref_2b, y_perf_2b, truth_2b, prefix="t2b")
        res_2b = analyze(p_ref_2b, p_perf_2b)
        err_2b = abs(float(res_2b.summary.tempo_dev_pct) - expected_105)
        summary_rows.append(
            {
                "case_id": "T2B_time_stretch",
                "synth_type": "B",
                "condition": "time_stretch rate=1/1.05 (-4.76%)",
                "expected_tempo_dev_pct": round(expected_105, 3),
                "measured_tempo_dev_pct": round(float(res_2b.summary.tempo_dev_pct), 3),
                "tempo_err_pctp": round(err_2b, 3),
                "mae_ms": round(float(res_2b.summary.mae_ms), 3),
                "rmse_ms": round(float(res_2b.summary.rmse_ms), 3),
                "sd_ms": round(float(res_2b.summary.sd_ms), 3),
                "coverage": round(float(res_2b.summary.coverage), 4),
                "extra_metric": (
                    f"n_matched={res_2b.summary.n_matched}/{res_2b.summary.n_ref_onsets}"
                ),
                "gate_pass": (
                    err_2b <= 0.5
                    and float(res_2b.summary.mae_ms) < 10.0
                    and float(res_2b.summary.coverage) > 0.9
                ),
            }
        )

        # --- T3: Section Tempo Change (Type A: bars 1-8 r=1.00, bars 9-16 r=1.10) ---
        y_ref_3, y_perf_3, truth_3 = generate_type_a(
            bpm=120.0,
            n_bars=16,
            subdivision=2,
            section_rates=[(1, 8, 1.00), (9, 16, 1.10)],
            seed=31,
        )
        p_ref_3, p_perf_3, _ = save_synth_pair(tmp, y_ref_3, y_perf_3, truth_3, prefix="t3")
        res_3 = analyze(p_ref_3, p_perf_3)

        expected_s2 = (1.0 / 1.10 - 1.0) * 100.0
        pure_errs: list[float] = []
        for tp in res_3.tempo:
            if tp.bar_end <= 8:
                zone = "section_1"
                exp_dev: float | None = 0.0
            elif tp.bar_start >= 9:
                zone = "section_2"
                exp_dev = expected_s2
            else:
                zone = "boundary_transition"
                exp_dev = None

            err_w = (
                abs(float(tp.tempo_dev_pct) - exp_dev)
                if (exp_dev is not None and tp.tempo_dev_pct is not None)
                else None
            )
            if err_w is not None:
                pure_errs.append(err_w)
            t3_window_rows.append(
                {
                    "bar_start": tp.bar_start,
                    "bar_end": tp.bar_end,
                    "ref_center_sec": round(tp.ref_center_sec, 3),
                    "zone": zone,
                    "expected_tempo_dev_pct": round(exp_dev, 3) if exp_dev is not None else "",
                    "measured_tempo_dev_pct": (
                        round(float(tp.tempo_dev_pct), 3) if tp.tempo_dev_pct is not None else ""
                    ),
                    "abs_err_pctp": round(err_w, 3) if err_w is not None else "",
                }
            )

        max_t3_err = max(pure_errs) if pure_errs else float("inf")
        expected_t3_global = (1.0 / 1.05 - 1.0) * 100.0  # 8 bars @ 1.00 + 8 bars @ 1.10 -> avg 1.05
        summary_rows.append(
            {
                "case_id": "T3_section_tempo",
                "synth_type": "A",
                "condition": "bars 1-8 r=1.00 / bars 9-16 r=1.10",
                "expected_tempo_dev_pct": round(expected_t3_global, 3),
                "measured_tempo_dev_pct": round(float(res_3.summary.tempo_dev_pct), 3),
                "tempo_err_pctp": round(max_t3_err, 3),
                "mae_ms": round(float(res_3.summary.mae_ms), 3),
                "rmse_ms": round(float(res_3.summary.rmse_ms), 3),
                "sd_ms": round(float(res_3.summary.sd_ms), 3),
                "coverage": round(float(res_3.summary.coverage), 4),
                "extra_metric": f"S1=0.0%/S2=-9.09%; max_win_err={max_t3_err:.3f}%p",
                "gate_pass": max_t3_err <= 1.0,
            }
        )

        # --- T4: Individual Hit Shifts (Type A: 10 hits +/-40ms) ---
        shift_indices = [8, 13, 18, 23, 28, 33, 38, 43, 48, 53]
        hit_shifts = {idx: (40.0 if i % 2 == 0 else -40.0) for i, idx in enumerate(shift_indices)}
        y_ref_4, y_perf_4, truth_4 = generate_type_a(
            bpm=120.0,
            n_bars=16,
            subdivision=1,
            global_r=1.0,
            hit_shifts_ms=hit_shifts,
            seed=41,
        )
        p_ref_4, p_perf_4, _ = save_synth_pair(tmp, y_ref_4, y_perf_4, truth_4, prefix="t4")
        res_4 = analyze(p_ref_4, p_perf_4)

        ref_offset = res_4.meta.ref.range[0]
        shifted_event_map: dict[int, float] = {}
        for truth_ev in truth_4.events:
            if truth_ev.index not in hit_shifts:
                continue
            nearest = min(res_4.events, key=lambda e: abs((e.t_ref + ref_offset) - truth_ev.t_ref))
            shifted_event_map[nearest.i] = hit_shifts[truth_ev.index]

        shifted_errs: list[float] = []
        unshifted_abs: list[float] = []
        for ev in res_4.events:
            is_shifted = ev.i in shifted_event_map
            exp_delta = shifted_event_map.get(ev.i, 0.0)
            err_ms = ev.delta_ms - exp_delta
            if is_shifted:
                shifted_errs.append(abs(err_ms))
            else:
                unshifted_abs.append(abs(ev.delta_ms))
            t4_hit_rows.append(
                {
                    "event_i": ev.i,
                    "bar": ev.bar,
                    "t_ref_sec": round(ev.t_ref, 4),
                    "is_shifted": is_shifted,
                    "expected_delta_ms": round(exp_delta, 2),
                    "measured_delta_ms": round(ev.delta_ms, 3),
                    "error_ms": round(err_ms, 3),
                }
            )

        max_shifted_err = max(shifted_errs) if shifted_errs else float("inf")
        mae_shifted_err = float(np.mean(shifted_errs)) if shifted_errs else float("inf")
        max_unshifted_abs = max(unshifted_abs) if unshifted_abs else float("inf")
        summary_rows.append(
            {
                "case_id": "T4_hit_shifts",
                "synth_type": "A",
                "condition": "10 shifted hits (±40ms)",
                "expected_tempo_dev_pct": 0.0,
                "measured_tempo_dev_pct": round(float(res_4.summary.tempo_dev_pct), 3),
                "tempo_err_pctp": round(abs(float(res_4.summary.tempo_dev_pct)), 3),
                "mae_ms": round(float(res_4.summary.mae_ms), 3),
                "rmse_ms": round(float(res_4.summary.rmse_ms), 3),
                "sd_ms": round(float(res_4.summary.sd_ms), 3),
                "coverage": round(float(res_4.summary.coverage), 4),
                "extra_metric": (
                    f"shifted_mae={mae_shifted_err:.2f}ms; "
                    f"shifted_max_err={max_shifted_err:.2f}ms; "
                    f"unshifted_max={max_unshifted_abs:.2f}ms"
                ),
                "gate_pass": (
                    len(shifted_event_map) == len(hit_shifts)
                    and max_shifted_err <= 10.0
                    and max_unshifted_abs < 10.0
                ),
            }
        )

        # --- T5: Boundary Padding Comparison (odd vs reflect, Type A r=1.05) ---
        y_ref_5, y_perf_5, truth_5 = generate_type_a(
            bpm=120.0, n_bars=16, subdivision=2, global_r=1.05, seed=51
        )
        p_ref_5, p_perf_5, _ = save_synth_pair(tmp, y_ref_5, y_perf_5, truth_5, prefix="t5")
        res_5_odd = analyze(p_ref_5, p_perf_5, config=DEFAULT_CONFIG)
        res_5_ref = analyze(
            p_ref_5, p_perf_5, config=DEFAULT_CONFIG.with_overrides(trend_pad_mode="reflect")
        )
        edge_odd = _edge_mae(res_5_odd)
        edge_ref = _edge_mae(res_5_ref)

        for label, pad_label, res_cur, edge_val in [
            ("T5_boundary_odd", "odd", res_5_odd, edge_odd),
            ("T5_boundary_reflect", "reflect", res_5_ref, edge_ref),
        ]:
            pad_used = res_cur.meta.params.get("trend_pad_mode", pad_label)
            summary_rows.append(
                {
                    "case_id": label,
                    "synth_type": "A",
                    "condition": f"r=1.05 pad={pad_used}",
                    "expected_tempo_dev_pct": round(expected_105, 3),
                    "measured_tempo_dev_pct": round(float(res_cur.summary.tempo_dev_pct), 3),
                    "tempo_err_pctp": round(
                        abs(float(res_cur.summary.tempo_dev_pct) - expected_105), 3
                    ),
                    "mae_ms": round(float(res_cur.summary.mae_ms), 3),
                    "rmse_ms": round(float(res_cur.summary.rmse_ms), 3),
                    "sd_ms": round(float(res_cur.summary.sd_ms), 3),
                    "coverage": round(float(res_cur.summary.coverage), 4),
                    "extra_metric": f"edge_2bar_mae={edge_val:.2f}ms",
                    "gate_pass": edge_val < 15.0,
                }
            )

        # Save plots before temporary directory cleans up
        _plot_t3_tempo(res_3, results_dir / "exp3_t3_tempo.png")
        _plot_t4_timing(res_4, t4_hit_rows, mae_shifted_err, results_dir / "exp3_t4_timing.png")
        _plot_t5_boundary(res_5_odd, res_5_ref, results_dir / "exp3_t5_boundary.png")

    # Save CSVs
    pd.DataFrame(summary_rows).to_csv(results_dir / "exp3_summary.csv", index=False)
    pd.DataFrame(t3_window_rows).to_csv(results_dir / "exp3_t3_windows.csv", index=False)
    pd.DataFrame(t4_hit_rows).to_csv(results_dir / "exp3_t4_hits.csv", index=False)

    return {
        "summary_rows": summary_rows,
        "outputs": [
            str(results_dir / "exp3_summary.csv"),
            str(results_dir / "exp3_t3_windows.csv"),
            str(results_dir / "exp3_t4_hits.csv"),
            str(results_dir / "exp3_t3_tempo.png"),
            str(results_dir / "exp3_t4_timing.png"),
            str(results_dir / "exp3_t5_boundary.png"),
        ],
    }


def main() -> None:
    report = run_exp3()
    print(json.dumps(report["summary_rows"], indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
