"""Shared loaders & validators for SPEC.md §12 real-audio experiments."""

from __future__ import annotations

import csv
import json
import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np

ROOT_DIR = Path(__file__).resolve().parent.parent
DEFAULT_SPLIT_PATH = ROOT_DIR / "data" / "split.json"


@dataclass(frozen=True)
class AnnotationSet:
    """Validated manual onset annotations from `data/annotations/<file>.csv`."""

    path: Path
    times_sec: np.ndarray  # monotonically non-decreasing float64 seconds
    labels: list[str]


def _normalize_split_key(entry: str) -> tuple[str, str]:
    """Return normalized (posix_path, basename) pair for split leakage checks."""
    cleaned = entry.strip().replace("\\", "/")
    posix = Path(cleaned).as_posix().lower()
    base = Path(cleaned).name.lower()
    return posix, base


def validate_split_json(split_path: Path = DEFAULT_SPLIT_PATH) -> dict[str, list[str]]:
    """Validate `data/split.json` has strictly disjoint `tuning` and `evaluation` lists."""
    if not split_path.is_file():
        return {"tuning": [], "evaluation": []}

    raw = json.loads(split_path.read_text(encoding="utf-8"))
    tuning = [str(x) for x in raw.get("tuning", [])]
    evaluation = [str(x) for x in raw.get("evaluation", [])]

    tuning_keys: set[str] = set()
    for item in tuning:
        posix, base = _normalize_split_key(item)
        tuning_keys.add(posix)
        tuning_keys.add(base)

    overlap: list[str] = []
    for item in evaluation:
        posix, base = _normalize_split_key(item)
        if posix in tuning_keys or base in tuning_keys:
            overlap.append(item)

    if overlap:
        raise ValueError(
            f"Data leakage detected in {split_path}: "
            f"files in both tuning and evaluation: {sorted(set(overlap))}"
        )
    return {"tuning": tuning, "evaluation": evaluation}


def load_annotations(csv_path: str | Path) -> AnnotationSet:
    """Load and validate a manual annotation CSV (`time_sec,label`, sorted ascending).

    Follows SPEC.md §12 & `experiment-runner` Pre-Flight integrity checks.
    """
    path = Path(csv_path)
    if not path.is_file():
        raise FileNotFoundError(f"Annotation CSV not found: {path}")

    times: list[float] = []
    labels: list[str] = []

    with path.open("r", encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        if reader.fieldnames is None:
            raise ValueError(f"Annotation CSV '{path.name}' is empty.")
        fields = [f.strip() for f in reader.fieldnames]
        reader.fieldnames = fields
        if "time_sec" not in fields or "label" not in fields:
            raise ValueError(
                f"Annotation CSV '{path.name}' must have header 'time_sec,label' (got {fields})."
            )

        for row_idx, row in enumerate(reader, start=2):
            raw_t = (row.get("time_sec") or "").strip()
            raw_lbl = (row.get("label") or "").strip()
            if not raw_t:
                continue
            try:
                t_val = float(raw_t)
            except ValueError as exc:
                raise ValueError(
                    f"Invalid numeric time_sec='{raw_t}' at {path.name}:{row_idx}"
                ) from exc
            if not math.isfinite(t_val) or t_val < 0.0:
                raise ValueError(
                    f"time_sec must be finite and >= 0 at {path.name}:{row_idx} (got {t_val})"
                )
            times.append(t_val)
            labels.append(raw_lbl or "onset")

    if not times:
        raise ValueError(f"Annotation CSV '{path.name}' contains 0 onset rows.")

    arr = np.asarray(times, dtype=np.float64)
    if arr.size > 1 and bool(np.any(np.diff(arr) < 0.0)):
        raise ValueError(
            f"Annotation CSV '{path.name}' time_sec values must be monotonically sorted."
        )

    return AnnotationSet(path=path, times_sec=arr, labels=labels)


def match_events_1to1(
    reference_times: np.ndarray,
    detected_times: np.ndarray,
    tolerance_ms: float = 50.0,
) -> tuple[list[tuple[int, int, float]], list[int], list[int]]:
    """Greedy 1:1 matching within ±tolerance_ms sorted by ascending |error|.

    Returns:
        Tuple of (matched[(ref_i, det_j, signed_err_ms)], unmatched_ref, unmatched_det).
    """
    tol_sec = float(tolerance_ms) / 1000.0
    ref = np.asarray(reference_times, dtype=np.float64)
    det = np.asarray(detected_times, dtype=np.float64)

    candidates: list[tuple[float, int, int, float]] = []
    for r_i, t_r in enumerate(ref):
        for d_j, t_d in enumerate(det):
            diff = float(t_d - t_r)
            abs_diff = abs(diff)
            if abs_diff <= tol_sec:
                candidates.append((abs_diff, r_i, d_j, diff * 1000.0))

    candidates.sort(key=lambda item: (item[0], item[1], item[2]))
    used_r: set[int] = set()
    used_d: set[int] = set()
    matched: list[tuple[int, int, float]] = []

    for _, r_i, d_j, signed_ms in candidates:
        if r_i in used_r or d_j in used_d:
            continue
        used_r.add(r_i)
        used_d.add(d_j)
        matched.append((r_i, d_j, signed_ms))

    matched.sort(key=lambda item: item[0])
    unmatched_r = [i for i in range(ref.size) if i not in used_r]
    unmatched_d = [j for j in range(det.size) if j not in used_d]
    return matched, unmatched_r, unmatched_d
