"""SPEC.md §12 Experiment 2: Alignment Performance (DTW-Only vs DTW + Precision Onset Matching).

Usage:
    uv run python -m experiments.exp2_alignment \
        --ref data/raw/song1_ref.wav \
        --perf data/raw/song1_perf.wav \
        --ref-ann data/annotations/song1_ref.csv \
        --perf-ann data/annotations/song1_perf.csv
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

from engine.align import align_dtw, build_dtw_features, map_ref_to_perf  # noqa: E402
from engine.config import DEFAULT_CONFIG, AnalysisConfig  # noqa: E402
from engine.features import extract_features  # noqa: E402
from engine.match import match_onsets  # noqa: E402
from engine.preprocess import preprocess_audio  # noqa: E402
from experiments.annotations import (  # noqa: E402
    load_annotations,
    match_events_1to1,
    validate_split_json,
)

RESULTS_DIR = Path(__file__).resolve().parent / "results"


def _plot_alignment_comparison(
    dtw_abs_ms: list[float],
    matched_abs_ms: list[float],
    summary_rows: list[dict[str, Any]],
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

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.6, 4.4))

    # Left: Bar comparison of MAE, Median, P95
    metrics = ["MAE", "Median AE", "P95 AE"]
    dtw_row = next(r for r in summary_rows if r["method"] == "dtw_only")
    ref_row = next(r for r in summary_rows if r["method"] == "dtw_plus_match")
    dtw_vals = [dtw_row["mae_ms"], dtw_row["median_ae_ms"], dtw_row["p95_ae_ms"]]
    ref_vals = [ref_row["mae_ms"], ref_row["median_ae_ms"], ref_row["p95_ae_ms"]]

    x = np.arange(len(metrics))
    w = 0.34

    finite_all = [float(v) for v in dtw_vals + ref_vals if v is not None]
    y_max = max(finite_all + [10.0]) * 1.25

    dtw_plot = [float(v) if v is not None else 0.0 for v in dtw_vals]
    b1 = ax1.bar(x - w / 2, dtw_plot, w, color="#94a3b8", label="DTW Only (46ms hop)")
    for bar, raw_v in zip(b1, dtw_vals, strict=True):
        if raw_v is not None:
            ax1.annotate(
                f"{raw_v:.1f}",
                (bar.get_x() + bar.get_width() / 2, float(raw_v)),
                textcoords="offset points",
                xytext=(0, 4),
                ha="center",
                fontsize=8.5,
                fontweight="bold",
            )

    if any(v is not None for v in ref_vals):
        ref_plot = [float(v) if v is not None else 0.0 for v in ref_vals]
        b2 = ax1.bar(
            x + w / 2, ref_plot, w, color="#2563eb", label="DTW + Precision Match (5.8ms hop)"
        )
        for bar, raw_v in zip(b2, ref_vals, strict=True):
            if raw_v is not None:
                ax1.annotate(
                    f"{raw_v:.1f}",
                    (bar.get_x() + bar.get_width() / 2, float(raw_v)),
                    textcoords="offset points",
                    xytext=(0, 4),
                    ha="center",
                    fontsize=8.5,
                    fontweight="bold",
                )
    else:
        for xi in x:
            ax1.annotate(
                "N/A\n(0 matched)",
                (xi + w / 2, y_max * 0.06),
                ha="center",
                va="bottom",
                fontsize=7.8,
                color="#dc2626",
                fontweight="bold",
            )

    ax1.set_xticks(x)
    ax1.set_xticklabels(metrics)
    ax1.set_ylabel("Absolute Alignment Error (ms)")
    ax1.set_title("Exp 2: Alignment Error Summary")
    ax1.set_ylim(0, y_max)
    ax1.legend(loc="upper left", frameon=True, facecolor="white")

    # Right: Boxplot of per-event absolute alignment errors
    if matched_abs_ms:
        ax2.boxplot(
            [dtw_abs_ms, matched_abs_ms],
            tick_labels=["DTW Only", "DTW + Match"],
            patch_artist=True,
            boxprops={"facecolor": "#dbeafe", "edgecolor": "#1e3a8a"},
            medianprops={"color": "#dc2626", "linewidth": 1.8},
        )
    else:
        ax2.boxplot(
            [dtw_abs_ms],
            positions=[1],
            tick_labels=["DTW Only"],
            patch_artist=True,
            boxprops={"facecolor": "#dbeafe", "edgecolor": "#1e3a8a"},
            medianprops={"color": "#dc2626", "linewidth": 1.8},
        )
        ax2.set_xlim(0.4, 2.6)
        ax2.set_xticks([1, 2])
        ax2.set_xticklabels(["DTW Only", "DTW + Match"])
        ax2.text(
            2,
            max(dtw_abs_ms) * 0.45 if dtw_abs_ms else 5.0,
            "N/A\n(0 matched)",
            ha="center",
            va="center",
            color="#dc2626",
            fontweight="bold",
        )

    ax2.set_ylabel("Absolute Alignment Error (ms)")
    ax2.set_title("Error Distribution Across Annotated Events")

    fig.tight_layout()
    fig.savefig(out_path)
    plt.close(fig)


def run_exp2(
    ref_audio: str | Path,
    perf_audio: str | Path,
    ref_ann_csv: str | Path,
    perf_ann_csv: str | Path,
    *,
    config: AnalysisConfig = DEFAULT_CONFIG,
    use_subseq: bool = False,
    ref_start: float | None = None,
    ref_end: float | None = None,
    perf_start: float | None = None,
    perf_end: float | None = None,
    results_dir: Path = RESULTS_DIR,
) -> dict[str, Any]:
    """Compare DTW-only vs DTW + precision onset matching against paired manual annotations.

    `ref_ann_csv` and `perf_ann_csv` must list the same number of corresponding hit timestamps
    (1-to-1 ordered pairs from the 30-second manual annotation window).
    """
    validate_split_json()
    ref_ann = load_annotations(ref_ann_csv)
    perf_ann = load_annotations(perf_ann_csv)
    if ref_ann.times_sec.size != perf_ann.times_sec.size:
        raise ValueError(
            f"Paired annotations must have equal row counts "
            f"(ref={ref_ann.times_sec.size}, perf={perf_ann.times_sec.size})."
        )

    results_dir.mkdir(parents=True, exist_ok=True)

    ref_track = preprocess_audio(ref_audio, config, start_sec=ref_start, end_sec=ref_end)
    perf_track = preprocess_audio(perf_audio, config, start_sec=perf_start, end_sec=perf_end)

    ref_feats = extract_features(ref_track.y, config, extract_beats=False)
    perf_feats = extract_features(perf_track.y, config, extract_beats=False)

    ref_mat = build_dtw_features(ref_feats.chroma, ref_feats.onset_env, config.onset_w)
    perf_mat = build_dtw_features(perf_feats.chroma, perf_feats.onset_env, config.onset_w)
    dtw = align_dtw(ref_mat, perf_mat, config, use_subseq=use_subseq)

    # 1. DTW-only prediction for every annotated reference onset
    ref_ann_local = ref_ann.times_sec - ref_track.range_sec[0]
    dtw_pred_orig = (
        map_ref_to_perf(ref_ann_local, dtw.t_ref_path, dtw.t_perf_path) + perf_track.range_sec[0]
    )
    dtw_abs_ms = [
        float(abs(pred - true) * 1000.0)
        for pred, true in zip(dtw_pred_orig, perf_ann.times_sec, strict=True)
    ]

    # 2. DTW + Precision 1:1 Onset Matching on detected onsets
    t_hat_all = map_ref_to_perf(ref_feats.onset_times, dtw.t_ref_path, dtw.t_perf_path)
    match_res = match_onsets(
        ref_feats.onset_times,
        perf_feats.onset_times,
        t_hat_all,
        match_window_ms=config.match_window_ms,
    )
    matched_ref_orig = np.array(
        [p.t_ref + ref_track.range_sec[0] for p in match_res.pairs], dtype=np.float64
    )
    matched_perf_orig = np.array(
        [p.t_perf + perf_track.range_sec[0] for p in match_res.pairs], dtype=np.float64
    )

    # Strict 1:1 association between annotated ref onsets and matched ref onsets within ±50ms ([B2])
    ann_to_pair_idx: dict[int, int] = {}
    if matched_ref_orig.size > 0:
        assoc_pairs, _, _ = match_events_1to1(
            ref_ann.times_sec, matched_ref_orig, tolerance_ms=50.0
        )
        for ann_i, pair_j, _ in assoc_pairs:
            ann_to_pair_idx[ann_i] = pair_j

    refined_abs_ms: list[float] = []
    dtw_on_matched_subset_ms: list[float] = []
    event_rows: list[dict[str, Any]] = []
    for idx, (t_r_true, t_p_true, t_p_dtw) in enumerate(
        zip(ref_ann.times_sec, perf_ann.times_sec, dtw_pred_orig, strict=True)
    ):
        dtw_err = abs(float(t_p_dtw - t_p_true)) * 1000.0
        refined_err: float | None = None
        if idx in ann_to_pair_idx:
            pair_j = ann_to_pair_idx[idx]
            refined_err = abs(float(matched_perf_orig[pair_j] - t_p_true)) * 1000.0
            refined_abs_ms.append(refined_err)
            dtw_on_matched_subset_ms.append(dtw_err)

        event_rows.append(
            {
                "event_idx": idx,
                "label": ref_ann.labels[idx],
                "t_ref_true_sec": round(float(t_r_true), 4),
                "t_perf_true_sec": round(float(t_p_true), 4),
                "dtw_abs_err_ms": round(dtw_err, 3),
                "refined_abs_err_ms": round(refined_err, 3) if refined_err is not None else "",
            }
        )

    def _summarize(name: str, errs: list[float], n_total: int) -> dict[str, Any]:
        if not errs:
            return {
                "method": name,
                "n_evaluated": 0,
                "n_annotated": n_total,
                "match_rate": 0.0,
                "mae_ms": None,
                "median_ae_ms": None,
                "rmse_ms": None,
                "p95_ae_ms": None,
            }
        arr = np.asarray(errs, dtype=np.float64)
        return {
            "method": name,
            "n_evaluated": len(errs),
            "n_annotated": n_total,
            "match_rate": round(len(errs) / max(1, n_total), 4),
            "mae_ms": round(float(np.mean(arr)), 3),
            "median_ae_ms": round(float(np.median(arr)), 3),
            "rmse_ms": round(float(np.sqrt(np.mean(arr**2))), 3),
            "p95_ae_ms": round(float(np.percentile(arr, 95)), 3),
        }

    n_total = int(ref_ann.times_sec.size)
    summary_rows = [
        _summarize("dtw_only", dtw_abs_ms, n_total),
        _summarize("dtw_only_matched_subset", dtw_on_matched_subset_ms, n_total),
        _summarize("dtw_plus_match", refined_abs_ms, n_total),
    ]

    csv_path = results_dir / "exp2_alignment.csv"
    detail_path = results_dir / "exp2_alignment_events.csv"
    png_path = results_dir / "exp2_alignment.png"
    pd.DataFrame(summary_rows).to_csv(csv_path, index=False)
    pd.DataFrame(event_rows).to_csv(detail_path, index=False)
    _plot_alignment_comparison(dtw_abs_ms, refined_abs_ms, summary_rows, png_path)

    return {
        "summary": summary_rows,
        "outputs": [str(csv_path), str(detail_path), str(png_path)],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="SPEC §12 Exp 2: DTW vs DTW+Match alignment")
    parser.add_argument("--ref", type=Path, required=True)
    parser.add_argument("--perf", type=Path, required=True)
    parser.add_argument("--ref-ann", type=Path, required=True)
    parser.add_argument("--perf-ann", type=Path, required=True)
    parser.add_argument("--use-subseq", action="store_true")
    parser.add_argument("--ref-start", type=float, default=None)
    parser.add_argument("--ref-end", type=float, default=None)
    parser.add_argument("--perf-start", type=float, default=None)
    parser.add_argument("--perf-end", type=float, default=None)
    parser.add_argument("--out-dir", type=Path, default=RESULTS_DIR)
    args = parser.parse_args()

    report = run_exp2(
        args.ref,
        args.perf,
        args.ref_ann,
        args.perf_ann,
        use_subseq=args.use_subseq,
        ref_start=args.ref_start,
        ref_end=args.ref_end,
        perf_start=args.perf_start,
        perf_end=args.perf_end,
        results_dir=args.out_dir,
    )
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
