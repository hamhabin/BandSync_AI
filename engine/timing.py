"""Tempo ratio r, Tempo Deviation %, trend (reflect/odd), and delta (SPEC §5.6-5.7)."""

from __future__ import annotations

import numpy as np

from engine.config import AnalysisConfig
from engine.features import assign_bar_number
from engine.match import MatchedPair
from engine.schema import BarBoundary, MatchedEvent, TempoPoint

_MIN_DTW_POINTS = 10


def _fit_tempo_ratio(t_ref: np.ndarray, t_perf: np.ndarray) -> tuple[float | None, float | None]:
    """Fit OLS slope r in `t_perf = a + r * t_ref` and compute `tempo_dev_pct = (1/r - 1) * 100`."""
    if t_ref.size < _MIN_DTW_POINTS or float(np.var(t_ref)) < 1e-12:
        return None, None
    r = float(np.polyfit(t_ref, t_perf, 1)[0])
    if not np.isfinite(r) or r <= 1e-6:
        return None, None
    tempo_dev_pct = float((1.0 / r - 1.0) * 100.0)
    return r, tempo_dev_pct


def _in_intervals(t_arr: np.ndarray, intervals: list[tuple[float, float]]) -> np.ndarray:
    """Return boolean mask of timestamps falling inside any `[start, end]` interval."""
    if t_arr.size == 0 or not intervals:
        return np.zeros(t_arr.size, dtype=bool)
    mask = np.zeros(t_arr.size, dtype=bool)
    for start, end in intervals:
        mask |= (t_arr >= start) & (t_arr <= end)
    return mask


def _split_segment_masks(
    t_ref: np.ndarray,
    exclude_intervals: list[tuple[float, float]] | None,
) -> list[np.ndarray]:
    """Split `t_ref` into continuous non-excluded segment masks separated by gaps."""
    if t_ref.size == 0:
        return []
    if not exclude_intervals:
        return [np.ones(t_ref.size, dtype=bool)]

    kept = ~_in_intervals(t_ref, exclude_intervals)
    if not np.any(kept):
        return []

    masks: list[np.ndarray] = []
    cur_start = -1e18
    for ex_s, ex_e in sorted(exclude_intervals):
        seg = kept & (t_ref >= cur_start) & (t_ref < ex_s)
        if np.any(seg):
            masks.append(seg)
        cur_start = max(cur_start, ex_e)
    tail = kept & (t_ref >= cur_start)
    if np.any(tail):
        masks.append(tail)
    return masks


def compute_tempo_windows(
    t_ref_path: np.ndarray,
    t_perf_path: np.ndarray,
    bars: list[BarBoundary],
    config: AnalysisConfig,
    *,
    exclude_intervals: list[tuple[float, float]] | None = None,
) -> tuple[list[TempoPoint], float | None]:
    """Compute sliding-bar tempo windows and overall summary `tempo_dev_pct` (SPEC §5.6)."""
    if not exclude_intervals:
        _, summary_tempo_dev = _fit_tempo_ratio(t_ref_path, t_perf_path)
    else:
        seg_masks = _split_segment_masks(t_ref_path, exclude_intervals)
        seg_r_weights: list[tuple[float, int]] = []
        for seg in seg_masks:
            r_seg, _ = _fit_tempo_ratio(t_ref_path[seg], t_perf_path[seg])
            if r_seg is not None:
                seg_r_weights.append((r_seg, int(np.sum(seg))))
        if seg_r_weights:
            total_w = sum(w for _, w in seg_r_weights)
            r_mean = sum(r * w for r, w in seg_r_weights) / float(total_w)
            summary_tempo_dev = float((1.0 / r_mean - 1.0) * 100.0) if r_mean > 1e-6 else None
        else:
            summary_tempo_dev = None

    if not bars:
        return [], summary_tempo_dev

    n_bars = len(bars)
    win = config.tempo_win_bars
    hop = config.tempo_hop_bars

    if n_bars >= win:
        window_spans = [(s, s + win - 1) for s in range(0, n_bars - win + 1, hop)]
    else:
        window_spans = [(0, n_bars - 1)]

    seg_masks = _split_segment_masks(t_ref_path, exclude_intervals) if exclude_intervals else []

    tempo_points: list[TempoPoint] = []
    for s_idx, e_idx in window_spans:
        b_start = bars[s_idx]
        b_end = bars[e_idx]
        w_start = b_start.ref_start
        w_end = b_end.ref_end
        center = 0.5 * (w_start + w_end)

        win_mask = (t_ref_path >= w_start) & (t_ref_path <= w_end)
        if not exclude_intervals:
            r_val, dev_pct = _fit_tempo_ratio(t_ref_path[win_mask], t_perf_path[win_mask])
        else:
            # Fit on the largest continuous non-excluded sub-segment inside the window
            best_seg: np.ndarray | None = None
            best_count = 0
            for seg in seg_masks:
                sub = win_mask & seg
                cnt = int(np.sum(sub))
                if cnt > best_count:
                    best_count = cnt
                    best_seg = sub
            if best_seg is not None and best_count >= _MIN_DTW_POINTS:
                r_val, dev_pct = _fit_tempo_ratio(t_ref_path[best_seg], t_perf_path[best_seg])
            else:
                r_val, dev_pct = None, None
        tempo_points.append(
            TempoPoint(
                bar_start=b_start.bar,
                bar_end=b_end.bar,
                ref_center_sec=float(center),
                r=r_val,
                tempo_dev_pct=dev_pct,
            )
        )

    return tempo_points, summary_tempo_dev


def _timestamps_to_bar_coords(t_ref: np.ndarray, bars: list[BarBoundary]) -> np.ndarray:
    """Map reference timestamps (sec) to continuous bar coordinates (bar 1 start = 1.0)."""
    if not bars:
        return t_ref / 2.0

    # Build monotonic knots: bar starts + final bar end
    knot_t = np.array([b.ref_start for b in bars] + [bars[-1].ref_end], dtype=np.float64)
    bar_durs = np.diff(knot_t)
    # Use interior full bars (when available) so a partial final bar doesn't skew median duration
    full_durs = bar_durs[:-1] if bar_durs.size > 1 else bar_durs
    pos_durs = full_durs[full_durs > 1e-6]
    med_bar_dur = float(np.median(pos_durs)) if pos_durs.size > 0 else 2.0

    # Keep the final bar's coordinate proportional to its actual duration to preserve symmetry
    last_bar_frac = max(0.05, float(bar_durs[-1] / med_bar_dur)) if bar_durs.size > 0 else 1.0
    knot_b = np.array(
        [float(b.bar) for b in bars] + [float(bars[-1].bar) + last_bar_frac],
        dtype=np.float64,
    )

    coords = np.interp(t_ref, knot_t, knot_b)
    # Linearly extrapolate outside bar knot range using median bar duration
    left_mask = t_ref < knot_t[0]
    if np.any(left_mask):
        coords[left_mask] = knot_b[0] + (t_ref[left_mask] - knot_t[0]) / med_bar_dur
    right_mask = t_ref > knot_t[-1]
    if np.any(right_mask):
        coords[right_mask] = knot_b[-1] + (t_ref[right_mask] - knot_t[-1]) / med_bar_dur
    return coords


def _compute_segment_timing_deviations(
    pairs: list[MatchedPair],
    bars: list[BarBoundary],
    config: AnalysisConfig,
) -> list[MatchedEvent]:
    """Compute timing deviations for a single continuous segment of matched pairs."""
    if not pairs:
        return []

    t_ref = np.array([p.t_ref for p in pairs], dtype=np.float64)
    t_perf = np.array([p.t_perf for p in pairs], dtype=np.float64)
    dt_sec = t_perf - t_ref

    bar_coords = _timestamps_to_bar_coords(t_ref, bars)
    half_win = float(config.trend_win_bars) / 2.0
    mode = config.trend_pad_mode

    # Mirror boundary events within `half_win` bars of start and end (SPEC §5.7)
    ext_b_parts = [bar_coords]
    ext_dt_parts = [dt_sec]

    if bar_coords.size >= 2:
        b_start = bar_coords[0]
        dt_start = dt_sec[0]
        start_mask = (np.arange(bar_coords.size) > 0) & ((bar_coords - b_start) <= half_win)
        if np.any(start_mask):
            b_mir_start = 2.0 * b_start - bar_coords[start_mask]
            if mode == "odd":
                dt_mir_start = 2.0 * dt_start - dt_sec[start_mask]
            else:
                dt_mir_start = dt_sec[start_mask]
            ext_b_parts.append(b_mir_start)
            ext_dt_parts.append(dt_mir_start)

        b_end = bar_coords[-1]
        dt_end = dt_sec[-1]
        end_mask = (np.arange(bar_coords.size) < bar_coords.size - 1) & (
            (b_end - bar_coords) <= half_win
        )
        if np.any(end_mask):
            b_mir_end = 2.0 * b_end - bar_coords[end_mask]
            if mode == "odd":
                dt_mir_end = 2.0 * dt_end - dt_sec[end_mask]
            else:
                dt_mir_end = dt_sec[end_mask]
            ext_b_parts.append(b_mir_end)
            ext_dt_parts.append(dt_mir_end)

    ext_b = np.concatenate(ext_b_parts)
    ext_dt = np.concatenate(ext_dt_parts)

    trend_sec = np.empty_like(dt_sec)
    for i in range(bar_coords.size):
        in_win = np.abs(ext_b - bar_coords[i]) <= half_win + 1e-9
        trend_sec[i] = float(np.median(ext_dt[in_win])) if np.any(in_win) else float(dt_sec[i])

    delta_sec = dt_sec - trend_sec

    events: list[MatchedEvent] = []
    for i, pair in enumerate(pairs):
        events.append(
            MatchedEvent(
                i=i,
                bar=assign_bar_number(pair.t_ref, bars),
                t_ref=pair.t_ref,
                t_perf=pair.t_perf,
                dt_ms=float(dt_sec[i] * 1000.0),
                trend_ms=float(trend_sec[i] * 1000.0),
                delta_ms=float(delta_sec[i] * 1000.0),
            )
        )
    return events


def compute_timing_deviations(
    pairs: list[MatchedPair],
    bars: list[BarBoundary],
    config: AnalysisConfig,
    *,
    exclude_intervals: list[tuple[float, float]] | None = None,
) -> list[MatchedEvent]:
    """Compute raw `dt`, moving-median `trend` (reflect/odd), and `delta = dt - trend` (ms)."""
    if not pairs:
        return []
    if not exclude_intervals:
        return _compute_segment_timing_deviations(pairs, bars, config)

    t_ref = np.array([p.t_ref for p in pairs], dtype=np.float64)
    seg_masks = _split_segment_masks(t_ref, exclude_intervals)
    all_events: list[MatchedEvent] = []
    for seg_mask in seg_masks:
        seg_pairs = [p for p, keep in zip(pairs, seg_mask, strict=True) if keep]
        all_events.extend(_compute_segment_timing_deviations(seg_pairs, bars, config))

    return [
        MatchedEvent(
            i=idx,
            bar=ev.bar,
            t_ref=ev.t_ref,
            t_perf=ev.t_perf,
            dt_ms=ev.dt_ms,
            trend_ms=ev.trend_ms,
            delta_ms=ev.delta_ms,
        )
        for idx, ev in enumerate(all_events)
    ]
