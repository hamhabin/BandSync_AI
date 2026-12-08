"""End-to-end pure-Python analysis pipeline and standalone CLI (SPEC.md §3, §5, §6)."""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np

from engine.align import align_dtw, build_dtw_features, map_ref_to_perf
from engine.arrangement import (
    build_exclusion_intervals,
    detect_arrangement_diffs,
    detect_fadeout,
)
from engine.config import DEFAULT_CONFIG, AnalysisConfig
from engine.features import (
    build_bars,
    extract_features,
    preview_reference_bars,
    slice_and_shift_bars,
    validate_bar1_start,
    validate_bpm_override,
)
from engine.match import match_onsets
from engine.metrics import compute_summary_and_sections
from engine.preprocess import preprocess_audio
from engine.schema import AnalysisMeta, AnalyzeResult, AudioTrackMeta
from engine.timing import compute_tempo_windows, compute_timing_deviations


def _resolve_bar_range(
    ref_start: float | None,
    ref_end: float | None,
    ref_bar_start: int | None,
    ref_bar_end: int | None,
    bars_orig: list,
) -> tuple[float | None, float | None]:
    """Resolve optional 1-indexed bar bounds against full-track reference bars."""
    bar_map = {b.bar: b for b in bars_orig}
    max_bar = bars_orig[-1].bar if bars_orig else 0

    resolved_start = ref_start
    if ref_bar_start is not None:
        if ref_bar_start not in bar_map:
            raise ValueError(
                f"ref_bar_start={ref_bar_start} is out of range (available bars: 1..{max_bar})."
            )
        resolved_start = bar_map[ref_bar_start].ref_start

    resolved_end = ref_end
    if ref_bar_end is not None:
        if ref_bar_end not in bar_map:
            raise ValueError(
                f"ref_bar_end={ref_bar_end} is out of range (available bars: 1..{max_bar})."
            )
        resolved_end = bar_map[ref_bar_end].ref_end

    return resolved_start, resolved_end


def _validate_exclude_ranges(
    exclude_ref_ranges: list[tuple[float, float]] | None,
) -> list[tuple[float, float]] | None:
    if not exclude_ref_ranges:
        return None
    validated: list[tuple[float, float]] = []
    for pair in exclude_ref_ranges:
        s, e = float(pair[0]), float(pair[1])
        if not (math.isfinite(s) and math.isfinite(e)) or s < 0.0 or e <= s:
            raise ValueError(
                f"exclude_ref_ranges entries must satisfy 0 <= start < end (got {pair})."
            )
        validated.append((s, e))
    return validated


def analyze(
    ref_path: str | Path,
    perf_path: str | Path,
    *,
    config: AnalysisConfig | None = None,
    ref_start: float | None = None,
    ref_end: float | None = None,
    perf_start: float | None = None,
    perf_end: float | None = None,
    use_subseq: bool = False,
    ref_filename: str | None = None,
    perf_filename: str | None = None,
    ref_bar_start: int | None = None,
    ref_bar_end: int | None = None,
    bpm_override: float | None = None,
    bar1_start_sec: float | None = None,
    exclude_ref_ranges: list[tuple[float, float]] | None = None,
    auto_exclude_arrangement: bool = True,
) -> AnalyzeResult:
    """Run the complete BandSync AI analysis pipeline and return validated AnalyzeResult."""
    cfg = config or DEFAULT_CONFIG
    bpm_fixed = validate_bpm_override(bpm_override)
    bar1_orig = validate_bar1_start(bar1_start_sec)
    validated_excludes = _validate_exclude_ranges(exclude_ref_ranges)

    if ref_bar_start is not None and ref_start is not None:
        raise ValueError("Specify either ref_start or ref_bar_start, not both.")
    if ref_bar_end is not None and ref_end is not None:
        raise ValueError("Specify either ref_end or ref_bar_end, not both.")
    if ref_bar_start is not None and ref_bar_start < 1:
        raise ValueError(f"ref_bar_start must be >= 1 (got {ref_bar_start}).")
    if ref_bar_end is not None and ref_bar_end < 1:
        raise ValueError(f"ref_bar_end must be >= 1 (got {ref_bar_end}).")
    if ref_bar_start is not None and ref_bar_end is not None and ref_bar_end < ref_bar_start:
        raise ValueError(f"ref_bar_end ({ref_bar_end}) must be >= ref_bar_start ({ref_bar_start}).")

    is_partial_ref = any(
        val is not None for val in (ref_start, ref_end, ref_bar_start, ref_bar_end)
    )

    # 5.1 Load & preprocess + 5.2 Feature extraction & 5.5 Bar boundaries
    if is_partial_ref:
        _, full_bpm, full_bars_orig = preview_reference_bars(
            ref_path,
            cfg,
            bpm_override=bpm_fixed,
            bar1_start_sec=bar1_orig,
            filename=ref_filename,
        )
        resolved_ref_start, resolved_ref_end = _resolve_bar_range(
            ref_start, ref_end, ref_bar_start, ref_bar_end, full_bars_orig
        )
        ref_track = preprocess_audio(
            ref_path,
            cfg,
            start_sec=resolved_ref_start,
            end_sec=resolved_ref_end,
            filename=ref_filename,
        )
        ref_feat_obj = extract_features(
            ref_track.y,
            cfg,
            extract_beats=False,
            bpm_override=full_bpm,
        )
        ref_active_dur = float(len(ref_track.y) / cfg.sr)
        bars = slice_and_shift_bars(full_bars_orig, ref_track.range_sec[0], ref_track.range_sec[1])
        if not bars:
            bars = build_bars(
                beat_times=np.array([], dtype=np.float64),
                duration_sec=ref_active_dur,
                bpm=full_bpm,
                beats_per_bar=cfg.beats_per_bar,
            )
    else:
        ref_track = preprocess_audio(
            ref_path,
            cfg,
            filename=ref_filename,
        )
        if bar1_orig is not None and bar1_orig >= ref_track.range_sec[1]:
            raise ValueError(
                f"bar1_start_sec ({bar1_orig:.2f}s) must be earlier than active reference end "
                f"({ref_track.range_sec[1]:.2f}s)."
            )
        ref_feat_obj = extract_features(
            ref_track.y,
            cfg,
            extract_beats=True,
            bpm_override=bpm_fixed,
        )
        local_bar1 = max(0.0, bar1_orig - ref_track.offset_sec) if bar1_orig is not None else None
        ref_active_dur = float(len(ref_track.y) / cfg.sr)
        bars = build_bars(
            beat_times=ref_feat_obj.beat_times,
            duration_sec=ref_active_dur,
            bpm=ref_feat_obj.bpm,
            beats_per_bar=cfg.beats_per_bar,
            bar1_start_sec=local_bar1,
        )

    perf_track = preprocess_audio(
        perf_path,
        cfg,
        start_sec=perf_start,
        end_sec=perf_end,
        filename=perf_filename,
    )
    perf_feat_obj = extract_features(perf_track.y, cfg, extract_beats=False)
    perf_active_dur = float(len(perf_track.y) / cfg.sr)

    fadeout_local = detect_fadeout(ref_track.y, cfg.sr, min_drop_db=cfg.fadeout_min_drop_db)
    fadeout_ref_sec = (
        round(float(ref_track.range_sec[0] + fadeout_local), 2)
        if fadeout_local is not None
        else None
    )

    # 5.3 Coarse DTW alignment
    ref_mat = build_dtw_features(ref_feat_obj.chroma, ref_feat_obj.onset_env, cfg.onset_w)
    perf_mat = build_dtw_features(perf_feat_obj.chroma, perf_feat_obj.onset_env, cfg.onset_w)
    dtw = align_dtw(ref_mat, perf_mat, cfg, use_subseq=use_subseq)

    # 5.4 Precision 1:1 onset matching with LIS monotonicity
    t_hat = map_ref_to_perf(ref_feat_obj.onset_times, dtw.t_ref_path, dtw.t_perf_path)
    matched = match_onsets(
        ref_onsets=ref_feat_obj.onset_times,
        perf_onsets=perf_feat_obj.onset_times,
        t_hat=t_hat,
        match_window_ms=cfg.match_window_ms,
    )

    # Arrangement difference detection & exclusion intervals (Issue #3)
    matched_ref_arr = np.array([p.t_ref for p in matched.pairs], dtype=np.float64)
    arrangement_diffs = detect_arrangement_diffs(
        dtw=dtw,
        ref_duration_sec=ref_active_dur,
        perf_duration_sec=perf_active_dur,
        bars=bars,
        config=cfg,
        ref_onsets=ref_feat_obj.onset_times,
        matched_ref_onsets=matched_ref_arr,
    )
    excluded_intervals = build_exclusion_intervals(
        validated_excludes,
        arrangement_diffs,
        ref_origin_sec=ref_track.range_sec[0],
        ref_active_dur=ref_active_dur,
        auto_exclude_arrangement=auto_exclude_arrangement,
    )

    # 5.6 Tempo windows & 5.7 Timing deviations
    tempo_points, summary_tempo_dev = compute_tempo_windows(
        dtw.t_ref_path,
        dtw.t_perf_path,
        bars,
        cfg,
        exclude_intervals=excluded_intervals,
    )
    events = compute_timing_deviations(
        matched.pairs,
        bars,
        cfg,
        exclude_intervals=excluded_intervals,
    )
    unmatched_ref = (
        [
            t
            for t in matched.unmatched_ref
            if not any(ex_s <= t <= ex_e for ex_s, ex_e in excluded_intervals)
        ]
        if excluded_intervals
        else matched.unmatched_ref
    )

    # 5.8 Metrics & 5.9 Flags
    summary, sections, warnings = compute_summary_and_sections(
        events=events,
        ref_onsets=ref_feat_obj.onset_times,
        bars=bars,
        tempo_points=tempo_points,
        summary_tempo_dev_pct=summary_tempo_dev,
        config=cfg,
        extra_warnings=dtw.warnings,
        exclude_intervals=excluded_intervals,
        arrangement_diffs=arrangement_diffs,
    )

    meta = AnalysisMeta(
        version="0.1.0",
        params=cfg.to_meta_params(),
        ref=AudioTrackMeta(
            filename=ref_track.filename,
            duration_sec=ref_track.duration_sec,
            offset_sec=ref_track.offset_sec,
            range=ref_track.range_sec,
        ),
        perf=AudioTrackMeta(
            filename=perf_track.filename,
            duration_sec=perf_track.duration_sec,
            offset_sec=perf_track.offset_sec,
            range=perf_track.range_sec,
        ),
        bpm_ref=ref_feat_obj.bpm,
        fadeout_ref_sec=fadeout_ref_sec,
    )

    return AnalyzeResult(
        meta=meta,
        summary=summary,
        bars=bars,
        tempo=tempo_points,
        events=events,
        unmatched_ref=unmatched_ref,
        sections=sections,
        arrangement_diffs=arrangement_diffs,
        warnings=warnings,
    )


def _cli(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="BandSync AI standalone analysis CLI")
    parser.add_argument("reference", help="Path to reference audio (WAV/MP3)")
    parser.add_argument("performance", help="Path to band performance audio (WAV/MP3)")
    parser.add_argument("--ref-start", type=float, default=None)
    parser.add_argument("--ref-end", type=float, default=None)
    parser.add_argument("--ref-bar-start", type=int, default=None)
    parser.add_argument("--ref-bar-end", type=int, default=None)
    parser.add_argument("--perf-start", type=float, default=None)
    parser.add_argument("--perf-end", type=float, default=None)
    parser.add_argument("--beats-per-bar", type=int, default=None)
    parser.add_argument("--bpm-override", type=float, default=None)
    parser.add_argument("--bar1-start", type=float, default=None)
    parser.add_argument("--exclude-ref-ranges", type=str, default=None)
    parser.add_argument("--no-auto-exclude", action="store_true")
    parser.add_argument("--use-subseq", action="store_true")
    parser.add_argument("--trend-pad-mode", choices=("reflect", "odd"), default=None)
    parser.add_argument("--out", type=Path, default=None, help="Optional JSON output file path")
    args = parser.parse_args(argv)

    exclude_ranges: list[tuple[float, float]] | None = None
    if args.exclude_ref_ranges:
        parsed_excl = json.loads(args.exclude_ref_ranges)
        exclude_ranges = [(float(a), float(b)) for a, b in parsed_excl]

    cfg = DEFAULT_CONFIG.with_overrides(
        trend_pad_mode=args.trend_pad_mode,
        beats_per_bar=args.beats_per_bar,
    )
    result = analyze(
        args.reference,
        args.performance,
        config=cfg,
        ref_start=args.ref_start,
        ref_end=args.ref_end,
        perf_start=args.perf_start,
        perf_end=args.perf_end,
        use_subseq=args.use_subseq,
        ref_bar_start=args.ref_bar_start,
        ref_bar_end=args.ref_bar_end,
        bpm_override=args.bpm_override,
        bar1_start_sec=args.bar1_start,
        exclude_ref_ranges=exclude_ranges,
        auto_exclude_arrangement=not args.no_auto_exclude,
    )
    payload = result.model_dump_json(indent=2)
    if args.out:
        args.out.write_text(payload, encoding="utf-8")
    else:
        sys.stdout.write(payload + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(_cli())
