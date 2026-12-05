"""SPEC.md §12 Robustness Experiment (T6 Count-In & T7 Perturbations).

Evaluates sensitivity of BandSync AI to gain reduction (-12dB), additive noise (SNR 30dB),
leading silence (2s), stick count-in (4 beats), and combined perturbations.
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
from synth.generate import apply_perturbations, generate_type_a  # noqa: E402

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
            "axes.titlesize": 11.5,
            "axes.labelsize": 10,
            "legend.fontsize": 9,
        }
    )


def _plot_robustness(rows: list[dict[str, Any]], out_path: Path) -> None:
    _setup_plot_style()
    pert_rows = [r for r in rows if r["case_id"] != "clean_baseline"]

    labels = [r["label"] for r in pert_rows]
    mae_diffs = [float(r["mae_diff_ms"]) for r in pert_rows]
    tempo_diffs = [float(r["tempo_diff_pctp"]) for r in pert_rows]
    coverages = [float(r["coverage"]) for r in pert_rows]

    y = np.arange(len(labels))
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(11.2, 4.8), sharey=True)

    # Panel 1: |Delta MAE| vs 5.0 ms gate
    colors_mae = ["#2563eb" if v < 5.0 else "#dc2626" for v in mae_diffs]
    bars1 = ax1.barh(y, mae_diffs, height=0.58, color=colors_mae, alpha=0.88)
    ax1.axvline(
        5.0,
        color="#dc2626",
        linestyle="--",
        linewidth=1.5,
        label="T7 Limit (< 5.0 ms)",
    )
    for bar, cov in zip(bars1, coverages, strict=True):
        w = bar.get_width()
        ax1.annotate(
            f"{w:.2f} ms (cov {cov:.2f})",
            (w, bar.get_y() + bar.get_height() / 2),
            textcoords="offset points",
            xytext=(5, 0),
            va="center",
            fontsize=8.3,
        )
    ax1.set_yticks(y)
    ax1.set_yticklabels(labels)
    ax1.invert_yaxis()
    ax1.set_xlabel("|ΔMAE(δ)| vs Clean Baseline (ms)")
    ax1.set_title("Timing Robustness (|ΔMAE|)")
    ax1.set_xlim(0, max(6.8, max(mae_diffs) * 1.45))
    ax1.legend(loc="lower right", frameon=True, facecolor="white")

    # Panel 2: |Delta Tempo Dev| vs 0.5 %p gate
    colors_t = ["#059669" if v < 0.5 else "#dc2626" for v in tempo_diffs]
    bars2 = ax2.barh(y, tempo_diffs, height=0.58, color=colors_t, alpha=0.88)
    ax2.axvline(
        0.5,
        color="#dc2626",
        linestyle="--",
        linewidth=1.5,
        label="T7 Limit (< 0.5 %p)",
    )
    for bar in bars2:
        w = bar.get_width()
        ax2.annotate(
            f"{w:.3f} %p",
            (w, bar.get_y() + bar.get_height() / 2),
            textcoords="offset points",
            xytext=(5, 0),
            va="center",
            fontsize=8.3,
        )
    ax2.set_xlabel("|ΔTempo Deviation| vs Clean Baseline (%p)")
    ax2.set_title("Tempo Robustness (|ΔTempo Dev|)")
    ax2.set_xlim(0, max(0.68, max(tempo_diffs) * 1.45))
    ax2.legend(loc="lower right", frameon=True, facecolor="white")

    fig.suptitle(
        "Exp 5 (T6 & T7): Robustness Under Gain, Noise, Silence, and Count-In Perturbations",
        fontsize=12.5,
        fontweight="bold",
        y=0.98,
    )
    fig.tight_layout(rect=(0.0, 0.0, 1.0, 0.94))
    fig.savefig(out_path)
    plt.close(fig)


def run_exp5_robustness(results_dir: Path = RESULTS_DIR) -> dict[str, Any]:
    """Run SPEC §12 Robustness experiment (T6 + T7 perturbations)."""
    results_dir.mkdir(parents=True, exist_ok=True)
    sr = DEFAULT_CONFIG.sr
    rows: list[dict[str, Any]] = []

    with tempfile.TemporaryDirectory(prefix="bandsync_exp5_") as tmp_str:
        tmp = Path(tmp_str)
        y_ref, y_perf_clean, _ = generate_type_a(
            bpm=120.0, n_bars=16, subdivision=2, global_r=1.05, seed=71
        )
        ref_path = tmp / "ref.wav"
        clean_path = tmp / "clean.wav"
        sf.write(str(ref_path), y_ref, sr)
        sf.write(str(clean_path), y_perf_clean, sr)

        base = analyze(ref_path, clean_path)
        base_mae = float(base.summary.mae_ms)
        base_tempo = float(base.summary.tempo_dev_pct)
        rows.append(
            {
                "case_id": "clean_baseline",
                "label": "Clean Baseline (r=1.05)",
                "mode": "standard",
                "mae_ms": round(base_mae, 3),
                "rmse_ms": round(float(base.summary.rmse_ms), 3),
                "sd_ms": round(float(base.summary.sd_ms), 3),
                "coverage": round(float(base.summary.coverage), 4),
                "tempo_dev_pct": round(base_tempo, 3),
                "mae_diff_ms": 0.0,
                "tempo_diff_pctp": 0.0,
                "gate_pass": True,
            }
        )

        cases: list[tuple[str, str, dict[str, Any], bool, bool]] = [
            ("gain_minus12db", "Gain -12 dB", {"gain_db": -12.0}, False, False),
            ("noise_snr30db", "White Noise (SNR 30 dB)", {"snr_db": 30.0}, False, False),
            (
                "leading_silence_2s",
                "Leading Silence (2.0 s)",
                {"leading_silence_sec": 2.0},
                False,
                False,
            ),
            (
                "stick_countin_4",
                "Stick Count-In (4 beats, subseq)",
                {"count_in_beats": 4, "count_in_bpm": 120.0},
                True,
                False,
            ),
            (
                "t6_silence_countin_subseq",
                "T6: 2s Silence + Count-In (subseq)",
                {"leading_silence_sec": 2.0, "count_in_beats": 4, "count_in_bpm": 120.0},
                True,
                False,
            ),
            (
                "t6_silence_countin_manual",
                "T6: 2s Silence + Count-In (perf_start)",
                {"leading_silence_sec": 2.0, "count_in_beats": 4, "count_in_bpm": 120.0},
                False,
                True,
            ),
            (
                "combined_all_stress",
                "Combined All (-12dB+Noise+2s+CI)",
                {
                    "gain_db": -12.0,
                    "snr_db": 30.0,
                    "leading_silence_sec": 2.0,
                    "count_in_beats": 4,
                    "count_in_bpm": 120.0,
                },
                True,
                False,
            ),
        ]

        for case_id, label, kwargs, use_subseq, use_manual_start in cases:
            y_pert, pmeta = apply_perturbations(y_perf_clean, sr=sr, seed=77, **kwargs)
            p_path = tmp / f"{case_id}.wav"
            sf.write(str(p_path), y_pert, sr)

            perf_start = pmeta["perf_content_start_sec"] if use_manual_start else None
            res = analyze(ref_path, p_path, perf_start=perf_start, use_subseq=use_subseq)

            mae_val = float(res.summary.mae_ms)
            tempo_val = float(res.summary.tempo_dev_pct)
            mae_diff = abs(mae_val - base_mae)
            tempo_diff = abs(tempo_val - base_tempo)
            mode = "perf_start" if use_manual_start else ("subseq" if use_subseq else "standard")

            rows.append(
                {
                    "case_id": case_id,
                    "label": label,
                    "mode": mode,
                    "mae_ms": round(mae_val, 3),
                    "rmse_ms": round(float(res.summary.rmse_ms), 3),
                    "sd_ms": round(float(res.summary.sd_ms), 3),
                    "coverage": round(float(res.summary.coverage), 4),
                    "tempo_dev_pct": round(tempo_val, 3),
                    "mae_diff_ms": round(mae_diff, 3),
                    "tempo_diff_pctp": round(tempo_diff, 3),
                    "gate_pass": mae_diff < 5.0 and tempo_diff < 0.5,
                }
            )

    pd.DataFrame(rows).to_csv(results_dir / "exp5_robustness.csv", index=False)
    _plot_robustness(rows, results_dir / "exp5_robustness.png")

    return {
        "rows": rows,
        "outputs": [
            str(results_dir / "exp5_robustness.csv"),
            str(results_dir / "exp5_robustness.png"),
        ],
    }


def main() -> None:
    report = run_exp5_robustness()
    print(json.dumps(report["rows"], indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
