"""Precision 1:1 onset matching with LIS monotonicity enforcement (SPEC.md §5.4)."""

from __future__ import annotations

from bisect import bisect_left
from dataclasses import dataclass

import numpy as np


@dataclass(frozen=True)
class MatchedPair:
    ref_idx: int
    perf_idx: int
    t_ref: float
    t_perf: float


@dataclass(frozen=True)
class MatchResult:
    pairs: list[MatchedPair]
    unmatched_ref: list[float]
    coverage: float


def _lis_indices(values: list[int]) -> list[int]:
    """Return indices of a Longest Strictly Increasing Subsequence in O(N log N)."""
    n = len(values)
    if n <= 1:
        return list(range(n))

    tails_val: list[int] = []
    tails_idx: list[int] = []
    prev = [-1] * n

    for i, v in enumerate(values):
        pos = bisect_left(tails_val, v)
        if pos == len(tails_val):
            tails_val.append(v)
            tails_idx.append(i)
        else:
            tails_val[pos] = v
            tails_idx[pos] = i
        if pos > 0:
            prev[i] = tails_idx[pos - 1]

    # Reconstruct subsequence indices
    seq: list[int] = []
    cur = tails_idx[-1]
    while cur != -1:
        seq.append(cur)
        cur = prev[cur]
    seq.reverse()
    return seq


def match_onsets(
    ref_onsets: np.ndarray,
    perf_onsets: np.ndarray,
    t_hat: np.ndarray,
    match_window_ms: float,
) -> MatchResult:
    """Match reference and performance onsets 1:1 within ±match_window_ms and enforce LIS.

    Steps (SPEC.md §5.4):
    1. Build all candidate pairs (r, p) with |t_perf[p] - t_hat[r]| <= match_window_ms.
    2. Sort candidates by ascending distance and greedily assign 1:1.
    3. Sort assigned pairs by t_ref and keep only the LIS on perf_idx (strictly increasing t_perf).
    4. Record remaining reference onsets as unmatched_ref and compute coverage.
    """
    n_ref = int(ref_onsets.size)
    n_perf = int(perf_onsets.size)
    if n_ref == 0:
        return MatchResult(pairs=[], unmatched_ref=[], coverage=0.0)
    if n_perf == 0:
        return MatchResult(
            pairs=[],
            unmatched_ref=[float(t) for t in ref_onsets],
            coverage=0.0,
        )

    window_sec = float(match_window_ms) / 1000.0
    candidates: list[tuple[float, int, int, int]] = []

    # Guard standalone callers passing unsorted perf_onsets (searchsorted requires ascending order)
    if n_perf > 1 and bool(np.any(np.diff(perf_onsets) < 0)):
        perf_order = np.argsort(perf_onsets, kind="mergesort")
        perf_sorted = perf_onsets[perf_order]
    else:
        perf_order = np.arange(n_perf)
        perf_sorted = perf_onsets

    # Use searchsorted on sorted perf_onsets to keep candidate generation O(N log M)
    left_bounds = np.searchsorted(perf_sorted, t_hat - window_sec, side="left")
    right_bounds = np.searchsorted(perf_sorted, t_hat + window_sec, side="right")

    for r_idx in range(n_ref):
        lo = int(left_bounds[r_idx])
        hi = int(right_bounds[r_idx])
        th = float(t_hat[r_idx])
        for s_idx in range(lo, hi):
            dist = abs(float(perf_sorted[s_idx]) - th)
            if dist <= window_sec:
                candidates.append((dist, r_idx, int(perf_order[s_idx]), s_idx))

    # Greedy 1:1 assignment by ascending distance
    candidates.sort(key=lambda item: (item[0], item[1], item[3]))
    used_ref: set[int] = set()
    used_perf: set[int] = set()
    assigned: list[tuple[int, int, int]] = []

    for _, r_idx, p_idx, s_idx in candidates:
        if r_idx not in used_ref and p_idx not in used_perf:
            used_ref.add(r_idx)
            used_perf.add(p_idx)
            assigned.append((r_idx, p_idx, s_idx))

    # Sort by reference time (r_idx) and keep LIS on sorted-time rank s_idx
    assigned.sort(key=lambda item: (float(ref_onsets[item[0]]), item[0]))
    if assigned:
        perf_order_vals = [s_idx for _, _, s_idx in assigned]
        keep_positions = _lis_indices(perf_order_vals)
        kept_raw = [assigned[k] for k in keep_positions]
        # Guard against equal timestamps in perf_onsets (strictly increasing t_perf)
        pairs: list[MatchedPair] = []
        last_tp = -1.0
        for r_idx, p_idx, _ in kept_raw:
            tr = float(ref_onsets[r_idx])
            tp = float(perf_onsets[p_idx])
            if tp > last_tp:
                pairs.append(MatchedPair(ref_idx=r_idx, perf_idx=p_idx, t_ref=tr, t_perf=tp))
                last_tp = tp
    else:
        pairs = []

    matched_ref_set = {p.ref_idx for p in pairs}
    unmatched_ref = [float(ref_onsets[i]) for i in range(n_ref) if i not in matched_ref_set]
    coverage = float(len(pairs) / n_ref)

    return MatchResult(pairs=pairs, unmatched_ref=unmatched_ref, coverage=coverage)
