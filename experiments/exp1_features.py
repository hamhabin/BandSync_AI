"""SPEC.md §12 Experiment 1: Feature Extraction Accuracy (Onset Precision/Recall/F1 ±50ms).

Usage (with real recordings in `data/raw/` and 30s CSVs in `data/annotations/`):
    uv run python -m experiments.exp1_features \
        --pair data/raw/song1_perf.wav:data/annotations/song1_perf.csv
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
from engine.features import extract_features  # noqa: E402
from engine.preprocess import preprocess_audio  # noqa: E402
from experiments.annotations import (  # noqa: E402
    load_annotations,
    match_events_1to1,
    validate_split_json,
)

RESULTS_DIR = Path(__file__).resolve().parent / "results"


def _plot_error_distribution(
    all_errors_ms: list[float],
    summary_rows: list[dict[str, Any]],
    tolerance_ms: float,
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

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(10.8, 4.4))

    # Left: Signed timing error histogram
    if all_errors_ms:
        arr = np.asarray(all_errors_ms, dtype=np.float64)
        bins = np.linspace(-tolerance_ms, tolerance_ms, 21)
        ax1.hist(arr, bins=bins, color="#2563eb", alpha=0.82, edgecolor="white")
        ax1.axvline(0.0, color="#1f2937", linewidth=1.2)
        ax1.axvline(
            tolerance_ms,
            color="#dc2626",
            linestyle=":",
            linewidth=1.3,
            label=f"±{tolerance_ms:.0f} ms",
        )
        ax1.axvline(-tolerance_ms, color="#dc2626", linestyle=":", linewidth=1.3)
        mae = float(np.mean(np.abs(arr)))
        bias = float(np.mean(arr))
        ax1.text(
            0.03,
            0.94,
            f"n={len(arr)}\nMAE={mae:.2f} ms\nBias={bias:+.2f} ms",
            transform=ax1.transAxes,
            va="top",
            fontsize=8.8,
            bbox={"boxstyle": "round,pad=0.3", "facecolor": "white", "edgecolor": "#cbd5e1"},
        )
        ax1.legend(loc="upper right", frameon=True, facecolor="white")
    else:
        ax1.text(0.5, 0.5, "No matched onsets", ha="center", va="center")

    ax1.set_title("Exp 1: Onset Timing Error Distribution (Detected - Manual)")
    ax1.set_xlabel("Signed Error (ms)")
    ax1.set_ylabel("Count")
    ax1.set_xlim(-tolerance_ms * 1.1, tolerance_ms * 1.1)

    # Right: Precision / Recall / F1 per track
    names = [r["track"] for r in summary_rows]
    x = np.arange(len(names))
    w = 0.24
    ax2.bar(x - w, [r["precision"] for r in summary_rows], w, color="#1e293b", label="Precision")
    ax2.bar(x, [r["recall"] for r in summary_rows], w, color="#2563eb", label="Recall")
    ax2.bar(x + w, [r["f1"] for r in summary_rows], w, color="#059669", label="F1-score")
    ax2.set_xticks(x)
    ax2.set_xticklabels(names, rotation=15, ha="right")
    ax2.set_ylim(0.0, 1.12)
    ax2.set_ylabel("Score")
    ax2.set_title(f"Onset Detection Scores (±{tolerance_ms:.0f} ms)")
    ax2.legend(loc="lower right", frameon=True, facecolor="white")

    fig.tight_layout()
    fig.savefig(out_path)
    plt.close(fig)


def evaluate_track_onsets(
    audio_path: str | Path,
    annotation_csv: str | Path,
    *,
    config: AnalysisConfig = DEFAULT_CONFIG,
    tolerance_ms: float = 50.0,
) -> tuple[dict[str, Any], list[float]]:
    """Evaluate onset detection Precision/Recall/F1 against manual annotations in original time."""
    ann = load_annotations(annotation_csv)
    t_min = float(ann.times_sec[0])
    t_max = float(ann.times_sec[-1])
    pad_sec = max(0.5, tolerance_ms / 1000.0 * 4.0)

    # Slice tightly around annotated 30s region while keeping original coordinate mapping
    req_start = max(0.0, t_min - pad_sec)
    req_end = t_max + pad_sec
    track = preprocess_audio(audio_path, config, start_sec=req_start, end_sec=req_end)
    feats = extract_features(track.y, config, extract_beats=False)

    # Convert analysis-local onset times back to original audio coordinates
    det_orig = feats.onset_times + track.range_sec[0]
    tol_sec = tolerance_ms / 1000.0
    window_mask = (det_orig >= t_min - tol_sec) & (det_orig <= t_max + tol_sec)
    det_in_window = det_orig[window_mask]

    matched, unmatched_ref, unmatched_det = match_events_1to1(
        ann.times_sec, det_in_window, tolerance_ms=tolerance_ms
    )
    tp = len(matched)
    fp = len(unmatched_det)
    fn = len(unmatched_ref)

    precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2.0 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0

    errors_ms = [err for _, _, err in matched]
    abs_errors = [abs(e) for e in errors_ms]

    row = {
        "track": Path(audio_path).stem,
        "audio_file": Path(audio_path).name,
        "annotation_file": Path(annotation_csv).name,
        "n_manual": int(ann.times_sec.size),
        "n_detected": int(det_in_window.size),
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "mae_ms": round(float(np.mean(abs_errors)), 3) if abs_errors else None,
        "median_abs_err_ms": round(float(np.median(abs_errors)), 3) if abs_errors else None,
        "mean_signed_err_ms": round(float(np.mean(errors_ms)), 3) if errors_ms else None,
        "sd_err_ms": (
            round(float(np.std(errors_ms, ddof=config.sd_ddof)), 3)
            if len(errors_ms) > config.sd_ddof
            else None
        ),
    }
    return row, errors_ms


def run_exp1(
    pairs: list[tuple[Path, Path]],
    *,
    results_dir: Path = RESULTS_DIR,
    tolerance_ms: float = 50.0,
    config: AnalysisConfig = DEFAULT_CONFIG,
) -> dict[str, Any]:
    """Run SPEC §12 Experiment 1 across one or more (audio, annotation_csv) pairs."""
    if not pairs:
        raise ValueError("Provide at least one (audio_path, annotation_csv) pair.")
    validate_split_json()
    results_dir.mkdir(parents=True, exist_ok=True)

    summary_rows: list[dict[str, Any]] = []
    all_errors_ms: list[float] = []
    for audio_path, ann_csv in pairs:
        row, errs = evaluate_track_onsets(
            audio_path, ann_csv, config=config, tolerance_ms=tolerance_ms
        )
        summary_rows.append(row)
        all_errors_ms.extend(errs)

    csv_path = results_dir / "exp1_features.csv"
    png_path = results_dir / "exp1_error_dist.png"
    pd.DataFrame(summary_rows).to_csv(csv_path, index=False)
    _plot_error_distribution(all_errors_ms, summary_rows, tolerance_ms, png_path)

    return {
        "rows": summary_rows,
        "outputs": [str(csv_path), str(png_path)],
    }


def _parse_pair(spec: str) -> tuple[Path, Path]:
    if ":" not in spec:
        raise argparse.ArgumentTypeError("Expected format '<audio_path>:<annotation_csv>'.")
    # Split on the last colon so Windows drive letters (e.g. C:\...) remain intact
    parts = spec.rsplit(":", 1)
    if len(parts) != 2 or not parts[0] or not parts[1]:
        raise argparse.ArgumentTypeError(f"Invalid pair specification: {spec}")
    return Path(parts[0]), Path(parts[1])


def main() -> None:
    parser = argparse.ArgumentParser(description="SPEC §12 Exp 1: Onset extraction accuracy")
    parser.add_argument(
        "--pair",
        action="append",
        required=True,
        help="Pair of '<audio_path>:<annotation_csv>' (repeatable). Use :: on Windows if needed.",
    )
    parser.add_argument("--tolerance-ms", type=float, default=50.0)
    parser.add_argument("--out-dir", type=Path, default=RESULTS_DIR)
    args = parser.parse_args()

    pairs: list[tuple[Path, Path]] = []
    for raw in args.pair:
        if "::" in raw:
            a, b = raw.split("::", 1)
            pairs.append((Path(a), Path(b)))
        else:
            pairs.append(_parse_pair(raw))

    report = run_exp1(pairs, results_dir=args.out_dir, tolerance_ms=args.tolerance_ms)
    print(json.dumps(report, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
