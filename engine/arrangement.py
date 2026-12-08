"""Automatic arrangement discrepancy and fadeout detection (Issue #3)."""

from __future__ import annotations

import librosa
import numpy as np

from engine.align import DtwAlignment
from engine.config import AnalysisConfig
from engine.features import assign_bar_number
from engine.schema import ArrangementDiff, ArrangementDiffKind, BarBoundary


def detect_fadeout(
    y: np.ndarray,
    sr: int,
    *,
    min_drop_db: float = 12.0,
    min_duration_sec: float = 3.0,
) -> float | None:
    """Detect trailing fadeout start time (analysis-local sec), or None if absent."""
    dur = float(len(y) / sr)
    if dur < 12.0 or y.size == 0:
        return None

    frame_length = 4096
    hop_length = 2048
    if y.size < frame_length:
        return None

    rms = librosa.feature.rms(y=y, frame_length=frame_length, hop_length=hop_length)[0]
    if rms.size < 10:
        return None

    times = librosa.frames_to_time(np.arange(rms.size), sr=sr, hop_length=hop_length).astype(
        np.float64
    )
    rms_db = 20.0 * np.log10(np.maximum(rms.astype(np.float64), 1e-8))

    # Smooth RMS curve over ~1.0s to ignore beat-level amplitude modulation
    dt = float(hop_length / sr)
    win = max(3, int(round(1.0 / dt)))
    if win % 2 == 0:
        win += 1
    kernel = np.ones(win, dtype=np.float64) / float(win)
    pad = win // 2
    padded = np.pad(rms_db, (pad, pad), mode="edge")
    smooth_db = np.convolve(padded, kernel, mode="valid")[: rms_db.size]

    # Reference body loudness from the main portion (first 70%)
    body_end = max(1, int(0.7 * smooth_db.size))
    body_db = float(np.percentile(smooth_db[:body_end], 85))

    # Trailing 1s must drop at least `min_drop_db` below body loudness
    tail_n = max(1, int(round(1.0 / dt)))
    tail_db = float(np.mean(smooth_db[-tail_n:]))
    if (body_db - tail_db) < min_drop_db:
        return None

    # Inspect trailing region (last 35% or max 25s)
    search_start_t = max(0.0, dur - min(25.0, 0.35 * dur))
    search_start_idx = int(np.searchsorted(times, search_start_t))

    # Ignore already-silent floor at the very end when fitting fade slope
    active_end_idx = smooth_db.size - 1
    while active_end_idx > search_start_idx and smooth_db[active_end_idx] < body_db - 36.0:
        active_end_idx -= 1
    if active_end_idx <= search_start_idx + 2:
        active_end_idx = smooth_db.size - 1

    # Walk backward from active tail to find where energy was last near the body level
    fade_start_idx = search_start_idx
    near_body_thresh = body_db - 2.5
    for idx in range(active_end_idx, search_start_idx - 1, -1):
        if smooth_db[idx] >= near_body_thresh:
            fade_start_idx = idx
            break

    fade_dur = float(times[active_end_idx] - times[fade_start_idx])
    if fade_dur < min_duration_sec:
        return None

    seg_t = times[fade_start_idx : active_end_idx + 1]
    seg_db = smooth_db[fade_start_idx : active_end_idx + 1]
    if seg_t.size < 4:
        return None

    total_drop = float(seg_db[0] - seg_db[-1])
    slope_db_per_sec = float(np.polyfit(seg_t - seg_t[0], seg_db, 1)[0])
    diffs = np.diff(seg_db)
    dec_ratio = float(np.mean(diffs <= 0.35))

    if total_drop < min_drop_db or slope_db_per_sec > -0.8 or dec_ratio < 0.70:
        return None

    return round(float(times[fade_start_idx]), 2)


def _merge_runs(
    runs: list[tuple[int, int]],
    t_axis: np.ndarray,
    gap_sec: float = 0.5,
) -> list[tuple[int, int]]:
    """Merge contiguous or closely spaced index intervals along `t_axis`."""
    if not runs:
        return []
    merged: list[tuple[int, int]] = [runs[0]]
    for s, e in runs[1:]:
        prev_s, prev_e = merged[-1]
        if float(t_axis[s] - t_axis[prev_e]) <= gap_sec:
            merged[-1] = (prev_s, max(prev_e, e))
        else:
            merged.append((s, e))
    return merged


def _find_stall_runs(
    t_primary: np.ndarray,
    t_secondary: np.ndarray,
    min_diff_sec: float,
    stall_ratio: float,
) -> list[tuple[int, int]]:
    """Find path runs where `t_primary` advances >= `min_diff_sec` while `t_secondary` stalls."""
    n = t_primary.size
    if n < 10:
        return []

    half_win = 0.75
    stalled = np.zeros(n, dtype=bool)
    for k in range(n):
        lo = int(np.searchsorted(t_primary, t_primary[k] - half_win, side="left"))
        hi = int(np.searchsorted(t_primary, t_primary[k] + half_win, side="right")) - 1
        hi = min(n - 1, max(lo, hi))
        dp = float(t_primary[hi] - t_primary[lo])
        if dp < 0.8:
            continue
        ds = float(t_secondary[hi] - t_secondary[lo])
        if (ds / dp) <= stall_ratio:
            stalled[k] = True

    raw_runs: list[tuple[int, int]] = []
    idx = 0
    while idx < n:
        if not stalled[idx]:
            idx += 1
            continue
        end = idx
        while end + 1 < n and stalled[end + 1]:
            end += 1
        raw_runs.append((idx, end))
        idx = end + 1

    valid_runs: list[tuple[int, int]] = []
    for s, e in _merge_runs(raw_runs, t_primary, gap_sec=0.5):
        dp = float(t_primary[e] - t_primary[s])
        ds = float(t_secondary[e] - t_secondary[s])
        if dp >= min_diff_sec and (ds / max(dp, 1e-6)) <= (stall_ratio + 0.05):
            valid_runs.append((s, e))
    return valid_runs


def _intervals_overlap(a0: float, a1: float, b0: float, b1: float) -> bool:
    return min(a1, b1) - max(a0, b0) > 0.5


def _make_diff(
    kind: ArrangementDiffKind,
    ref_start: float,
    ref_end: float,
    perf_start: float,
    perf_end: float,
    bars: list[BarBoundary],
    detail: str,
) -> ArrangementDiff:
    b_start = assign_bar_number(ref_start, bars) if bars else None
    b_end = assign_bar_number(ref_end, bars) if bars else None
    if b_start is not None and b_end is not None and b_end < b_start:
        b_end = b_start
    return ArrangementDiff(
        kind=kind,
        ref_start=round(max(0.0, float(ref_start)), 3),
        ref_end=round(max(0.0, float(ref_end)), 3),
        perf_start=round(max(0.0, float(perf_start)), 3),
        perf_end=round(max(0.0, float(perf_end)), 3),
        bar_start=b_start,
        bar_end=b_end,
        detail=detail,
    )


def detect_arrangement_diffs(
    dtw: DtwAlignment,
    ref_duration_sec: float,
    perf_duration_sec: float,
    bars: list[BarBoundary],
    config: AnalysisConfig,
    *,
    ref_onsets: np.ndarray | None = None,
    matched_ref_onsets: np.ndarray | None = None,
) -> list[ArrangementDiff]:
    """Detect ref-only, perf-only, and mismatched arrangement segments from DTW alignment."""
    t_ref = dtw.t_ref_path
    t_perf = dtw.t_perf_path
    if t_ref.size < 4 or t_perf.size < 4:
        return []

    min_diff = config.arrangement_min_diff_sec
    stall_ratio = config.arrangement_stall_ratio
    diffs: list[ArrangementDiff] = []

    # 1. Unmapped leading/trailing tails in bidirectional subsequence mode
    if dtw.used_subseq:
        if t_ref[0] >= min_diff:
            diffs.append(
                _make_diff(
                    "ref_only",
                    0.0,
                    float(t_ref[0]),
                    0.0,
                    float(t_perf[0]),
                    bars,
                    "원곡 앞부분에만 있는 구간(미디 인트로 등)이 감지되었습니다.",
                )
            )
        if (ref_duration_sec - float(t_ref[-1])) >= min_diff:
            diffs.append(
                _make_diff(
                    "ref_only",
                    float(t_ref[-1]),
                    ref_duration_sec,
                    float(t_perf[-1]),
                    perf_duration_sec,
                    bars,
                    "원곡 뒷부분에만 있는 구간(페이드아웃·아웃트로 등)이 감지되었습니다.",
                )
            )
        if t_perf[0] >= min_diff:
            diffs.append(
                _make_diff(
                    "perf_only",
                    0.0,
                    float(t_ref[0]),
                    0.0,
                    float(t_perf[0]),
                    bars,
                    "합주 앞부분에만 있는 추가 구간(카운트인·여유 연주)이 감지되었습니다.",
                )
            )
        if (perf_duration_sec - float(t_perf[-1])) >= min_diff:
            diffs.append(
                _make_diff(
                    "perf_only",
                    float(t_ref[-1]),
                    float(t_ref[-1]),
                    float(t_perf[-1]),
                    perf_duration_sec,
                    bars,
                    "합주 뒷부분에만 있는 추가 엔딩 구간이 감지되었습니다.",
                )
            )

    # 2. Path stalls (one timeline advances while the other stays fixed)
    for s, e in _find_stall_runs(t_ref, t_perf, min_diff, stall_ratio):
        rs, re_ = float(t_ref[s]), float(t_ref[e])
        if any(
            d.kind == "ref_only" and _intervals_overlap(rs, re_, d.ref_start, d.ref_end)
            for d in diffs
        ):
            continue
        diffs.append(
            _make_diff(
                "ref_only",
                rs,
                re_,
                float(t_perf[s]),
                float(t_perf[e]),
                bars,
                "원곡에만 존재하는 구간(합주 생략 또는 편곡 차이)이 감지되었습니다.",
            )
        )

    for s, e in _find_stall_runs(t_perf, t_ref, min_diff, stall_ratio):
        ps, pe = float(t_perf[s]), float(t_perf[e])
        if any(
            d.kind == "perf_only" and _intervals_overlap(ps, pe, d.perf_start, d.perf_end)
            for d in diffs
        ):
            continue
        diffs.append(
            _make_diff(
                "perf_only",
                float(t_ref[s]),
                float(t_ref[e]),
                ps,
                pe,
                bars,
                "합주에만 추가된 구간(솔로·추가 라인·연주 연장)이 감지되었습니다.",
            )
        )

    # 3. High-cost content mismatches along diagonal path
    costs = dtw.step_costs
    if costs.size >= 10:
        dt_steps = np.diff(t_ref)
        pos_steps = dt_steps[dt_steps > 1e-4]
        med_dt = float(np.median(pos_steps)) if pos_steps.size > 0 else 0.046
        win = max(5, int(round(1.5 / max(med_dt, 0.01))))
        if win % 2 == 0:
            win += 1
        kernel = np.ones(win, dtype=np.float64) / float(win)
        pad = win // 2
        smoothed = np.convolve(np.pad(costs, (pad, pad), mode="edge"), kernel, mode="valid")[
            : costs.size
        ]

        med_cost = float(np.median(smoothed))
        mad = float(np.median(np.abs(smoothed - med_cost)))
        robust_std = 1.4826 * mad
        threshold = max(
            config.arrangement_min_cost,
            med_cost + config.arrangement_cost_sigma * robust_std,
        )

        high_mask = smoothed > threshold
        raw_mismatches: list[tuple[int, int]] = []
        idx = 0
        n = smoothed.size
        while idx < n:
            if not high_mask[idx]:
                idx += 1
                continue
            end = idx
            while end + 1 < n and high_mask[end + 1]:
                end += 1
            raw_mismatches.append((idx, end))
            idx = end + 1

        for s, e in _merge_runs(raw_mismatches, t_ref, gap_sec=0.5):
            rs, re_ = float(t_ref[s]), float(t_ref[e])
            if (re_ - rs) < min_diff:
                continue
            if any(_intervals_overlap(rs, re_, d.ref_start, d.ref_end) for d in diffs):
                continue

            # False-positive guard: if onsets inside the window match well, do not flag mismatch
            if ref_onsets is not None and matched_ref_onsets is not None:
                n_in = int(np.sum((ref_onsets >= rs) & (ref_onsets <= re_)))
                if n_in >= 3:
                    n_m = int(np.sum((matched_ref_onsets >= rs) & (matched_ref_onsets <= re_)))
                    if (n_m / n_in) >= config.min_coverage:
                        continue

            diffs.append(
                _make_diff(
                    "mismatch",
                    rs,
                    re_,
                    float(t_perf[s]),
                    float(t_perf[e]),
                    bars,
                    "원곡과 합주의 편곡·화성 구성이 다른 구간이 감지되었습니다.",
                )
            )

    diffs.sort(key=lambda d: (d.ref_start, d.perf_start))
    return diffs


def merge_intervals(intervals: list[tuple[float, float]]) -> list[tuple[float, float]]:
    """Sort and merge overlapping `[start, end]` intervals."""
    valid = [(float(s), float(e)) for s, e in intervals if e > s]
    if not valid:
        return []
    valid.sort(key=lambda pair: pair[0])
    merged: list[tuple[float, float]] = [valid[0]]
    for s, e in valid[1:]:
        ps, pe = merged[-1]
        if s <= pe + 1e-6:
            merged[-1] = (ps, max(pe, e))
        else:
            merged.append((s, e))
    return merged


def build_exclusion_intervals(
    user_exclude_orig: list[tuple[float, float]] | None,
    arrangement_diffs: list[ArrangementDiff],
    *,
    ref_origin_sec: float,
    ref_active_dur: float,
    auto_exclude_arrangement: bool,
) -> list[tuple[float, float]]:
    """Combine user-specified ref exclusions and detected arrangement diffs (analysis-local sec)."""
    raw: list[tuple[float, float]] = []

    if user_exclude_orig:
        for orig_s, orig_e in user_exclude_orig:
            local_s = max(0.0, float(orig_s) - ref_origin_sec)
            local_e = min(ref_active_dur, float(orig_e) - ref_origin_sec)
            if local_e > local_s:
                raw.append((local_s, local_e))

    if auto_exclude_arrangement:
        for d in arrangement_diffs:
            if d.kind in ("ref_only", "mismatch"):
                if d.ref_end > d.ref_start:
                    raw.append((d.ref_start, d.ref_end))
            elif d.kind == "perf_only":
                # Middle perf-only insertion creates a DTW step discontinuity at ref_start..ref_end
                if 0.25 < d.ref_start < (ref_active_dur - 0.25):
                    raw.append(
                        (
                            max(0.0, d.ref_start - 0.15),
                            min(ref_active_dur, d.ref_end + 0.15),
                        )
                    )

    return merge_intervals(raw)
