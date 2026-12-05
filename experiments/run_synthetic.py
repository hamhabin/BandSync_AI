"""Run all synthetic SPEC.md §12 experiments (Exp 3 + Exp 5 Robustness) and write a report."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from experiments.exp3_deviation import RESULTS_DIR, run_exp3
from experiments.exp5_robustness import run_exp5_robustness

ROOT_DIR = Path(__file__).resolve().parent.parent
SPLIT_PATH = ROOT_DIR / "data" / "split.json"


def check_split_integrity(split_path: Path = SPLIT_PATH) -> dict[str, Any]:
    """Validate that data/split.json tuning and evaluation sets are strictly disjoint."""
    if not split_path.exists():
        return {"exists": False, "disjoint": True, "overlap": [], "tuning": 0, "evaluation": 0}
    data = json.loads(split_path.read_text(encoding="utf-8"))
    tuning = set(data.get("tuning", []))
    evaluation = set(data.get("evaluation", []))
    overlap = sorted(tuning & evaluation)
    if overlap:
        raise ValueError(f"data/split.json leakage detected between tuning & evaluation: {overlap}")
    return {
        "exists": True,
        "disjoint": True,
        "overlap": overlap,
        "tuning": len(tuning),
        "evaluation": len(evaluation),
    }


def _format_markdown_report(
    split_info: dict[str, Any],
    exp3_rows: list[dict[str, Any]],
    exp5_rows: list[dict[str, Any]],
) -> str:
    lines = [
        "# BandSync AI — Synthetic Benchmark Scorecard (SPEC §12 Exp 3 & Robustness)",
        "",
        f"- `data/split.json` disjoint check: **PASS** "
        f"(tuning={split_info['tuning']}, evaluation={split_info['evaluation']})",
        "",
        "## Experiment 3: Deviation Analysis Performance (Synthetic Type A & B, T1–T5)",
        "",
        "| Case | Type | Condition | Expected Tempo (%) | Measured Tempo (%) | "
        "Tempo Err (%p) | MAE (ms) | RMSE (ms) | SD (ms) | Coverage | Notes | Gate |",
        "|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|",
    ]
    for r in exp3_rows:
        gate = "PASS" if r["gate_pass"] else "FAIL"
        lines.append(
            f"| `{r['case_id']}` | {r['synth_type']} | {r['condition']} | "
            f"{r['expected_tempo_dev_pct']:.2f} | {r['measured_tempo_dev_pct']:.2f} | "
            f"{r['tempo_err_pctp']:.3f} | {r['mae_ms']:.2f} | {r['rmse_ms']:.2f} | "
            f"{r['sd_ms']:.2f} | {r['coverage']:.3f} | {r['extra_metric']} | **{gate}** |"
        )

    lines.extend(
        [
            "",
            "## Experiment 5: Robustness & Count-In Sensitivity (T6 & T7)",
            "",
            "| Case | Mode | MAE (ms) | RMSE (ms) | SD (ms) | Coverage | "
            "Tempo Dev (%) | |ΔMAE| (ms) | |ΔTempo| (%p) | Gate |",
            "|---|---|---:|---:|---:|---:|---:|---:|---:|---|",
        ]
    )
    for r in exp5_rows:
        gate = "PASS" if r["gate_pass"] else "FAIL"
        lines.append(
            f"| `{r['case_id']}` | {r['mode']} | {r['mae_ms']:.2f} | {r['rmse_ms']:.2f} | "
            f"{r['sd_ms']:.2f} | {r['coverage']:.3f} | {r['tempo_dev_pct']:.2f} | "
            f"{r['mae_diff_ms']:.2f} | {r['tempo_diff_pctp']:.3f} | **{gate}** |"
        )

    lines.extend(
        [
            "",
            "## Generated Artifacts",
            "- `experiments/results/exp3_summary.csv`",
            "- `experiments/results/exp3_t3_windows.csv`",
            "- `experiments/results/exp3_t4_hits.csv`",
            "- `experiments/results/exp3_t3_tempo.png`",
            "- `experiments/results/exp3_t4_timing.png`",
            "- `experiments/results/exp3_t5_boundary.png`",
            "- `experiments/results/exp5_robustness.csv`",
            "- `experiments/results/exp5_robustness.png`",
            "",
        ]
    )
    return "\n".join(lines)


def main() -> None:
    split_info = check_split_integrity()
    exp3 = run_exp3(RESULTS_DIR)
    exp5 = run_exp5_robustness(RESULTS_DIR)

    report_md = _format_markdown_report(split_info, exp3["summary_rows"], exp5["rows"])
    report_path = RESULTS_DIR / "synthetic_scorecard.md"
    report_path.write_text(report_md, encoding="utf-8")
    print(report_md)


if __name__ == "__main__":
    main()
