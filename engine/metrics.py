"""Summary/section timing metrics (MAE, RMSE, SD, coverage) and issue flagging (SPEC §5.8-9)."""

from __future__ import annotations

import numpy as np

from engine.config import AnalysisConfig
from engine.schema import (
    ArrangementDiff,
    BarBoundary,
    MatchedEvent,
    SectionFlag,
    SectionMetrics,
    SummaryMetrics,
    TempoPoint,
)


def _compute_delta_stats(
    deltas_ms: np.ndarray,
    ddof: int,
) -> tuple[float | None, float | None, float | None]:
    if deltas_ms.size == 0:
        return None, None, None
    mae = float(np.mean(np.abs(deltas_ms)))
    rmse = float(np.sqrt(np.mean(deltas_ms**2)))
    if deltas_ms.size <= ddof:
        sd = 0.0
    else:
        sd = float(np.std(deltas_ms, ddof=ddof))
    return mae, rmse, sd


def _in_intervals(t_arr: np.ndarray, intervals: list[tuple[float, float]]) -> np.ndarray:
    if t_arr.size == 0 or not intervals:
        return np.zeros(t_arr.size, dtype=bool)
    mask = np.zeros(t_arr.size, dtype=bool)
    for start, end in intervals:
        mask |= (t_arr >= start) & (t_arr <= end)
    return mask


def _excluded_overlap_sec(
    w_start: float,
    w_end: float,
    intervals: list[tuple[float, float]] | None,
) -> float:
    if not intervals or w_end <= w_start:
        return 0.0
    total = 0.0
    for ex_s, ex_e in intervals:
        ov = min(w_end, ex_e) - max(w_start, ex_s)
        if ov > 0.0:
            total += ov
    return total


def compute_summary_and_sections(
    events: list[MatchedEvent],
    ref_onsets: np.ndarray,
    bars: list[BarBoundary],
    tempo_points: list[TempoPoint],
    summary_tempo_dev_pct: float | None,
    config: AnalysisConfig,
    extra_warnings: list[str] | None = None,
    exclude_intervals: list[tuple[float, float]] | None = None,
    arrangement_diffs: list[ArrangementDiff] | None = None,
) -> tuple[SummaryMetrics, list[SectionMetrics], list[str]]:
    """Compute overall `summary`, windowed `sections` with flags, and top-level `warnings`."""
    active_ref_onsets = (
        ref_onsets[~_in_intervals(ref_onsets, exclude_intervals)]
        if exclude_intervals
        else ref_onsets
    )
    n_ref = int(active_ref_onsets.size)
    n_matched = len(events)
    coverage = float(n_matched / n_ref) if n_ref > 0 else 0.0
    coverage = min(1.0, max(0.0, coverage))

    all_deltas = np.array([e.delta_ms for e in events], dtype=np.float64)
    mae_all, rmse_all, sd_all = _compute_delta_stats(all_deltas, ddof=config.sd_ddof)

    summary = SummaryMetrics(
        mae_ms=mae_all,
        rmse_ms=rmse_all,
        sd_ms=sd_all,
        coverage=coverage,
        tempo_dev_pct=summary_tempo_dev_pct,
        n_ref_onsets=n_ref,
        n_matched=n_matched,
    )

    bar_map = {b.bar: b for b in bars}
    event_t_ref = np.array([e.t_ref for e in events], dtype=np.float64)

    sections: list[SectionMetrics] = []
    n_sections = len(tempo_points)
    for idx, tp in enumerate(tempo_points):
        b_start = bar_map.get(tp.bar_start)
        b_end = bar_map.get(tp.bar_end)
        if b_start is None or b_end is None:
            continue

        w_start = b_start.ref_start
        w_end = b_end.ref_end
        is_first = idx == 0 and tp.bar_start == bars[0].bar
        is_last = idx == n_sections - 1

        # Match assign_bar_number: include any pickup/pre-beat-1 onsets (t < bars[0].ref_start)
        if is_first:
            ref_lo = np.ones_like(active_ref_onsets, dtype=bool)
            ev_lo = np.ones_like(event_t_ref, dtype=bool)
        else:
            ref_lo = active_ref_onsets >= w_start
            ev_lo = event_t_ref >= w_start

        if is_last:
            ref_hi = active_ref_onsets <= w_end
            ev_hi = event_t_ref <= w_end
        else:
            ref_hi = active_ref_onsets < w_end
            ev_hi = event_t_ref < w_end

        ref_mask = ref_lo & ref_hi
        ev_mask = ev_lo & ev_hi

        sec_n_ref = int(np.sum(ref_mask))
        sec_deltas = all_deltas[ev_mask] if all_deltas.size > 0 else np.array([], dtype=np.float64)
        sec_cov = float(sec_deltas.size / sec_n_ref) if sec_n_ref > 0 else 0.0
        sec_cov = min(1.0, max(0.0, sec_cov))

        s_mae, s_rmse, s_sd = _compute_delta_stats(sec_deltas, ddof=config.sd_ddof)

        sec_dur = max(w_end - w_start, 1e-6)
        excl_ov = _excluded_overlap_sec(w_start, w_end, exclude_intervals)
        excl_ratio = excl_ov / sec_dur
        touches_arr_diff = excl_ov > 0.0 or bool(
            arrangement_diffs
            and any(
                d.kind in ("ref_only", "mismatch")
                and min(w_end, d.ref_end) > max(w_start, d.ref_start) + 0.05
                for d in arrangement_diffs
            )
        )

        flags: list[SectionFlag] = []
        if excl_ratio >= 0.5:
            flags.append("arrangement_diff")
        else:
            if s_mae is not None and s_mae > config.flag_delta_ms:
                flags.append("timing")
            if tp.tempo_dev_pct is not None and abs(tp.tempo_dev_pct) > config.flag_tempo_pct:
                flags.append("tempo")
            if sec_n_ref == 0:
                flags.append("arrangement_diff" if touches_arr_diff else "no_onsets")
            elif sec_cov < config.min_coverage:
                flags.append("low_coverage")
            if touches_arr_diff and "arrangement_diff" not in flags:
                flags.append("arrangement_diff")

        sections.append(
            SectionMetrics(
                bar_start=tp.bar_start,
                bar_end=tp.bar_end,
                mae_ms=s_mae,
                rmse_ms=s_rmse,
                sd_ms=s_sd,
                coverage=sec_cov,
                tempo_dev_pct=tp.tempo_dev_pct,
                flags=flags,
            )
        )

    warnings: list[str] = []
    if summary.coverage < config.min_coverage:
        warnings.append("low_coverage")
    if extra_warnings:
        for w in extra_warnings:
            if w not in warnings:
                warnings.append(w)

    return summary, sections, warnings
