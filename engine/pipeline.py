"""End-to-end pure-Python analysis pipeline and standalone CLI (SPEC.md §3, §5, §6)."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from engine.align import align_dtw, build_dtw_features, map_ref_to_perf
from engine.config import DEFAULT_CONFIG, AnalysisConfig
from engine.features import build_bars, extract_features
from engine.match import match_onsets
from engine.metrics import compute_summary_and_sections
from engine.preprocess import preprocess_audio
from engine.schema import AnalysisMeta, AnalyzeResult, AudioTrackMeta
from engine.timing import compute_tempo_windows, compute_timing_deviations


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
) -> AnalyzeResult:
    """Run the complete BandSync AI analysis pipeline and return validated AnalyzeResult."""
    cfg = config or DEFAULT_CONFIG

    # 5.1 Load & preprocess
    ref_track = preprocess_audio(
        ref_path,
        cfg,
        start_sec=ref_start,
        end_sec=ref_end,
        filename=ref_filename,
    )
    perf_track = preprocess_audio(
        perf_path,
        cfg,
        start_sec=perf_start,
        end_sec=perf_end,
        filename=perf_filename,
    )

    # 5.2 Feature extraction & 5.5 Bar boundaries (beat_track only needed on reference)
    ref_feat_obj = extract_features(ref_track.y, cfg, extract_beats=True)
    perf_feat_obj = extract_features(perf_track.y, cfg, extract_beats=False)

    ref_active_dur = float(len(ref_track.y) / cfg.sr)
    bars = build_bars(
        beat_times=ref_feat_obj.beat_times,
        duration_sec=ref_active_dur,
        bpm=ref_feat_obj.bpm,
        beats_per_bar=cfg.beats_per_bar,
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

    # 5.6 Tempo windows & 5.7 Timing deviations
    tempo_points, summary_tempo_dev = compute_tempo_windows(
        dtw.t_ref_path, dtw.t_perf_path, bars, cfg
    )
    events = compute_timing_deviations(matched.pairs, bars, cfg)

    # 5.8 Metrics & 5.9 Flags
    summary, sections, warnings = compute_summary_and_sections(
        events=events,
        ref_onsets=ref_feat_obj.onset_times,
        bars=bars,
        tempo_points=tempo_points,
        summary_tempo_dev_pct=summary_tempo_dev,
        config=cfg,
        extra_warnings=dtw.warnings,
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
    )

    return AnalyzeResult(
        meta=meta,
        summary=summary,
        bars=bars,
        tempo=tempo_points,
        events=events,
        unmatched_ref=matched.unmatched_ref,
        sections=sections,
        warnings=warnings,
    )


def _cli(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="BandSync AI standalone analysis CLI")
    parser.add_argument("reference", help="Path to reference audio (WAV/MP3)")
    parser.add_argument("performance", help="Path to band performance audio (WAV/MP3)")
    parser.add_argument("--ref-start", type=float, default=None)
    parser.add_argument("--ref-end", type=float, default=None)
    parser.add_argument("--perf-start", type=float, default=None)
    parser.add_argument("--perf-end", type=float, default=None)
    parser.add_argument("--use-subseq", action="store_true")
    parser.add_argument("--trend-pad-mode", choices=("reflect", "odd"), default=None)
    parser.add_argument("--out", type=Path, default=None, help="Optional JSON output file path")
    args = parser.parse_args(argv)

    cfg = DEFAULT_CONFIG.with_overrides(trend_pad_mode=args.trend_pad_mode)
    result = analyze(
        args.reference,
        args.performance,
        config=cfg,
        ref_start=args.ref_start,
        ref_end=args.ref_end,
        perf_start=args.perf_start,
        perf_end=args.perf_end,
        use_subseq=args.use_subseq,
    )
    payload = result.model_dump_json(indent=2)
    if args.out:
        args.out.write_text(payload, encoding="utf-8")
    else:
        sys.stdout.write(payload + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(_cli())
