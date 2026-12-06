"""SPEC.md §12 Experiment 4: Multi-Take Comparison (2-3 Takes Against Same Reference).

Usage:
    uv run python -m experiments.exp4_multitake \
        --ref data/raw/song1_ref.wav \
        --takes data/raw/song1_take1.wav data/raw/song1_take2.wav data/raw/song1_take3.wav
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import matplotlib
import numpy as np
import pandas as pd

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

from engine.config import DEFAULT_CONFIG, AnalysisConfig  # noqa: E402
from engine.pipeline import analyze  # noqa: E402
from experiments.annotations import validate_split_json  # noqa: E402

RESULTS_DIR = Path(__file__).resolve().parent / "results"


def _plot_multitake(
    rows: list[dict[str, Any]],
    config: AnalysisConfig,
    out_path: Path,
) -> None:
    plt.rcParams.update(
        {
            "figure.dpi": 150,
            "savefig.dpi": 150,
            "axes.spines.top": False,
            "axes.spines.right": False,
            "axes.grid": True,
            "grid.alpha": 0.25,
            "grid.linestyle": "--",
        }
    )

    labels = [r["take_label"] for r in rows]
    mae_raw: list[float | None] = [r["mae_ms"] for r in rows]
    sd_raw: list[float | None] = [r["sd_ms"] for r in rows]
    tempo_raw: list[float | None] = [r["tempo_dev_pct"] for r in rows]

    x = np.arange(len(labels))
    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.8, 4.5))

    # Left: Timing MAE & SD grouped bar chart (skip None bars & mark N/A, [N1])
    w = 0.34
    finite_timing = [float(v) for v in mae_raw + sd_raw if v is not None]
    y_timing_max = max([config.flag_delta_ms * 1.15] + [v * 1.25 for v in finite_timing])

    mae_x = [xi - w / 2 for xi, v in zip(x, mae_raw, strict=True) if v is not None]
    mae_y = [float(v) for v in mae_raw if v is not None]
    sd_x = [xi + w / 2 for xi, v in zip(x, sd_raw, strict=True) if v is not None]
    sd_y = [float(v) for v in sd_raw if v is not None]

    b1 = ax1.bar(mae_x, mae_y, w, color="#18181b", label="MAE (ms)")
    b2 = ax1.bar(sd_x, sd_y, w, color="#64748b", label="SD (ms)")
    ax1.axhline(
        config.flag_delta_ms,
        color="#dc2626",
        linestyle=":",
        linewidth=1.4,
        label=f"Flag Limit ({config.flag_delta_ms:.0f} ms)",
    )
    for bar in list(b1) + list(b2):
        h = bar.get_height()
        ax1.annotate(
            f"{h:.1f}",
            (bar.get_x() + bar.get_width() / 2, h),
            textcoords="offset points",
            xytext=(0, 4),
            ha="center",
            fontsize=8.5,
            fontweight="bold",
        )
    for xi, m_v, s_v in zip(x, mae_raw, sd_raw, strict=True):
        if m_v is None and s_v is None:
            ax1.annotate(
                "N/A",
                (xi, y_timing_max * 0.05),
                ha="center",
                va="bottom",
                fontsize=8.5,
                color="#dc2626",
                fontweight="bold",
            )
    ax1.set_xticks(x)
    ax1.set_xticklabels(labels)
    ax1.set_ylabel("Timing Deviation (ms)")
    ax1.set_title("Exp 4: Multi-Take Timing Comparison")
    ax1.set_ylim(0, y_timing_max)
    ax1.legend(loc="upper right", frameon=True, facecolor="white", fontsize=8.5)

    # Right: Global Tempo Deviation (%) bar chart (skip None bars & mark N/A, [N1])
    finite_tempo = [abs(float(v)) for v in tempo_raw if v is not None]
    lim = max([config.flag_tempo_pct * 1.35] + [v * 1.3 for v in finite_tempo])

    t_x = [xi for xi, v in zip(x, tempo_raw, strict=True) if v is not None]
    t_y = [float(v) for v in tempo_raw if v is not None]
    bar_colors = ["#dc2626" if abs(v) > config.flag_tempo_pct else "#2563eb" for v in t_y]
    b3 = ax2.bar(t_x, t_y, 0.45, color=bar_colors, alpha=0.9)
    ax2.axhline(0.0, color="#475569", linewidth=1.0)
    ax2.axhline(
        config.flag_tempo_pct,
        color="#dc2626",
        linestyle=":",
        linewidth=1.4,
        label=f"Flag Limit (±{config.flag_tempo_pct:.0f}%)",
    )
    ax2.axhline(-config.flag_tempo_pct, color="#dc2626", linestyle=":", linewidth=1.4)
    for bar in b3:
        h = bar.get_height()
        va = "bottom" if h >= 0 else "top"
        dy = 4 if h >= 0 else -12
        ax2.annotate(
            f"{h:+.2f}%",
            (bar.get_x() + bar.get_width() / 2, h),
            textcoords="offset points",
            xytext=(0, dy),
            ha="center",
            va=va,
            fontsize=8.5,
            fontweight="bold",
        )
    for xi, t_v in zip(x, tempo_raw, strict=True):
        if t_v is None:
            ax2.annotate(
                "N/A",
                (xi, 0.0),
                textcoords="offset points",
                xytext=(0, 6),
                ha="center",
                va="bottom",
                fontsize=8.5,
                color="#dc2626",
                fontweight="bold",
            )
    ax2.set_xticks(x)
    ax2.set_xticklabels(labels)
    ax2.set_ylabel("Tempo Deviation (%)  [+ faster / - slower]")
    ax2.set_title("Exp 4: Multi-Take Tempo Comparison")
    ax2.set_ylim(-lim, lim)
    ax2.legend(loc="upper right", frameon=True, facecolor="white", fontsize=8.5)

    fig.tight_layout()
    fig.savefig(out_path)
    plt.close(fig)


def run_exp4(
    ref_audio: str | Path,
    take_audios: list[str | Path],
    *,
    take_labels: list[str] | None = None,
    config: AnalysisConfig = DEFAULT_CONFIG,
    use_subseq: bool = False,
    ref_start: float | None = None,
    ref_end: float | None = None,
    results_dir: Path = RESULTS_DIR,
) -> dict[str, Any]:
    """Run SPEC §12 Experiment 4 comparing 2+ takes against a shared reference."""
    if len(take_audios) < 2:
        raise ValueError("Experiment 4 requires at least 2 performance takes for comparison.")
    validate_split_json()
    results_dir.mkdir(parents=True, exist_ok=True)

    labels = take_labels or [f"Take {i + 1}" for i in range(len(take_audios))]
    if len(labels) != len(take_audios):
        raise ValueError("Length of take_labels must match take_audios.")

    rows: list[dict[str, Any]] = []
    for label, perf_path in zip(labels, take_audios, strict=True):
        res = analyze(
            ref_audio,
            perf_path,
            config=config,
            ref_start=ref_start,
            ref_end=ref_end,
            use_subseq=use_subseq,
        )
        s = res.summary
        bpm_perf = (
            res.meta.bpm_ref * (1.0 + s.tempo_dev_pct / 100.0)
            if s.tempo_dev_pct is not None
            else None
        )
        flagged = sum(1 for sec in res.sections if sec.flags)
        rows.append(
            {
                "take_label": label,
                "perf_file": Path(perf_path).name,
                "ref_file": Path(ref_audio).name,
                "bpm_ref": round(res.meta.bpm_ref, 2),
                "bpm_perf": round(bpm_perf, 2) if bpm_perf is not None else None,
                "tempo_dev_pct": round(s.tempo_dev_pct, 3) if s.tempo_dev_pct is not None else None,
                "mae_ms": round(s.mae_ms, 3) if s.mae_ms is not None else None,
                "rmse_ms": round(s.rmse_ms, 3) if s.rmse_ms is not None else None,
                "sd_ms": round(s.sd_ms, 3) if s.sd_ms is not None else None,
                "coverage": round(s.coverage, 4),
                "n_flagged_sections": flagged,
                "warnings": ";".join(res.warnings),
            }
        )

    csv_path = results_dir / "exp4_multitake.csv"
    png_path = results_dir / "exp4_multitake.png"
    pd.DataFrame(rows).to_csv(csv_path, index=False)
    _plot_multitake(rows, config, png_path)

    return {
        "rows": rows,
        "outputs": [str(csv_path), str(png_path)],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="SPEC §12 Exp 4: Multi-take comparison")
    parser.add_argument("--ref", type=Path, required=True)
    parser.add_argument("--takes", type=Path, nargs="+", required=True)
    parser.add_argument("--labels", type=str, nargs="*", default=None)
    parser.add_argument("--use-subseq", action="store_true")
    parser.add_argument("--ref-start", type=float, default=None)
    parser.add_argument("--ref-end", type=float, default=None)
    parser.add_argument("--out-dir", type=Path, default=RESULTS_DIR)
    args = parser.parse_args()

    report = run_exp4(
        args.ref,
        args.takes,
        take_labels=args.labels if args.labels else None,
        use_subseq=args.use_subseq,
        ref_start=args.ref_start,
        ref_end=args.ref_end,
        results_dir=args.out_dir,
    )
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
