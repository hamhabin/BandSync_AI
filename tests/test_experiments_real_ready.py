"""End-to-end & regression tests for SPEC §12 real-audio experiment scripts (Exp 1, 2, 4)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
import soundfile as sf

from engine.config import DEFAULT_CONFIG
from experiments.annotations import load_annotations, validate_split_json
from experiments.exp1_features import run_exp1
from experiments.exp2_alignment import run_exp2
from experiments.exp4_multitake import run_exp4
from synth.generate import generate_type_a


def _write_annotation_csv(path: Path, times: list[float], labels: list[str] | None = None) -> Path:
    rows = ["time_sec,label"]
    for idx, t_val in enumerate(times):
        lbl = labels[idx] if labels else "kick"
        rows.append(f"{t_val:.6f},{lbl}")
    path.write_text("\n".join(rows) + "\n", encoding="utf-8")
    return path


def test_annotations_validation_and_split_disjoint_guard(tmp_path: Path) -> None:
    """B3 & N5: Whitespace CSV headers preserve labels; split.json catches basename leakage."""
    # Valid CSV with leading/trailing spaces in header names ([B3])
    spaced_csv = tmp_path / "spaced.csv"
    spaced_csv.write_text(" time_sec , label \n0.5,kick\n1.0,snare\n1.5,hihat\n", encoding="utf-8")
    ann = load_annotations(spaced_csv)
    assert ann.times_sec.tolist() == [0.5, 1.0, 1.5]
    assert ann.labels == ["kick", "snare", "hihat"]

    # Unsorted CSV rejected
    bad_order = _write_annotation_csv(tmp_path / "unsorted.csv", [1.0, 0.5])
    with pytest.raises(ValueError, match="monotonically sorted"):
        load_annotations(bad_order)

    # Missing header rejected
    bad_hdr = tmp_path / "bad_header.csv"
    bad_hdr.write_text("sec,kind\n0.5,kick\n", encoding="utf-8")
    with pytest.raises(ValueError, match="time_sec,label"):
        load_annotations(bad_hdr)

    # Disjoint split.json passes
    split_ok = tmp_path / "split_ok.json"
    split_ok.write_text(
        json.dumps({"tuning": ["data/raw/song1.wav"], "evaluation": ["data/raw/song2.wav"]}),
        encoding="utf-8",
    )
    assert validate_split_json(split_ok) == {
        "tuning": ["data/raw/song1.wav"],
        "evaluation": ["data/raw/song2.wav"],
    }

    # Path-variant / basename leakage rejected ([N5])
    split_leak = tmp_path / "split_leak.json"
    split_leak.write_text(
        json.dumps({"tuning": ["data/raw/song1.wav"], "evaluation": ["song1.wav"]}),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="leakage"):
        validate_split_json(split_leak)


def test_exp1_exp2_exp4_end_to_end_on_synthetic_data(tmp_path: Path) -> None:
    """Exp 1, 2, and 4 produce valid CSV + PNG outputs using engine modules."""
    sr = DEFAULT_CONFIG.sr
    y_ref, y_perf_t1, truth_t1 = generate_type_a(
        bpm=120.0, n_bars=8, subdivision=1, global_r=1.05, seed=101
    )
    _, y_perf_t2, _ = generate_type_a(bpm=120.0, n_bars=8, subdivision=1, global_r=1.02, seed=102)

    ref_wav = tmp_path / "song_ref.wav"
    t1_wav = tmp_path / "song_take1.wav"
    t2_wav = tmp_path / "song_take2.wav"
    sf.write(str(ref_wav), y_ref, sr)
    sf.write(str(t1_wav), y_perf_t1, sr)
    sf.write(str(t2_wav), y_perf_t2, sr)

    ref_ann = _write_annotation_csv(
        tmp_path / "song_ref.csv",
        [e.t_ref for e in truth_t1.events],
        [e.kind for e in truth_t1.events],
    )
    t1_ann = _write_annotation_csv(
        tmp_path / "song_take1.csv",
        [e.t_perf for e in truth_t1.events],
        [e.kind for e in truth_t1.events],
    )

    out_dir = tmp_path / "results"

    # Exp 1: Onset extraction F1 ±50ms
    r1 = run_exp1([(t1_wav, t1_ann)], results_dir=out_dir)
    assert len(r1["rows"]) == 1
    assert r1["rows"][0]["f1"] > 0.9
    assert (out_dir / "exp1_features.csv").is_file()
    assert (out_dir / "exp1_error_dist.png").is_file()

    # Exp 2: DTW-only vs DTW + precision matching (1:1 + matched subset)
    r2 = run_exp2(ref_wav, t1_wav, ref_ann, t1_ann, results_dir=out_dir)
    methods = {row["method"]: row for row in r2["summary"]}
    assert set(methods) == {"dtw_only", "dtw_only_matched_subset", "dtw_plus_match"}
    assert methods["dtw_plus_match"]["mae_ms"] is not None
    assert methods["dtw_plus_match"]["mae_ms"] <= methods["dtw_only"]["mae_ms"] + 5.0
    assert (out_dir / "exp2_alignment.csv").is_file()
    assert (out_dir / "exp2_alignment.png").is_file()

    # Exp 4: Multi-take comparison (2 takes)
    r4 = run_exp4(ref_wav, [t1_wav, t2_wav], take_labels=["Take 1", "Take 2"], results_dir=out_dir)
    assert len(r4["rows"]) == 2
    assert abs(r4["rows"][0]["tempo_dev_pct"] - (-4.76)) < 1.0
    assert abs(r4["rows"][1]["tempo_dev_pct"] - (-1.96)) < 1.0
    assert (out_dir / "exp4_multitake.csv").is_file()
    assert (out_dir / "exp4_multitake.png").is_file()


def test_b2_exp2_zero_matches_returns_none_not_zero_ms(tmp_path: Path) -> None:
    """B2: When 0 annotated onsets match precision pairs, report None instead of fake 0.0ms."""
    sr = DEFAULT_CONFIG.sr
    y_ref, y_perf, _ = generate_type_a(bpm=120.0, n_bars=4, subdivision=1, global_r=1.0, seed=105)
    ref_wav = tmp_path / "ref.wav"
    perf_wav = tmp_path / "perf.wav"
    sf.write(str(ref_wav), y_ref, sr)
    sf.write(str(perf_wav), y_perf, sr)

    # Deliberately place manual annotations far from any real hit (>50ms away from every onset)
    ref_ann = _write_annotation_csv(tmp_path / "ref_miss.csv", [0.25, 0.75, 1.25])
    perf_ann = _write_annotation_csv(tmp_path / "perf_miss.csv", [0.25, 0.75, 1.25])

    out_dir = tmp_path / "zero_match_out"
    r2 = run_exp2(ref_wav, perf_wav, ref_ann, perf_ann, results_dir=out_dir)
    methods = {row["method"]: row for row in r2["summary"]}

    assert methods["dtw_plus_match"]["n_evaluated"] == 0
    assert methods["dtw_plus_match"]["match_rate"] == 0.0
    assert methods["dtw_plus_match"]["mae_ms"] is None
    assert methods["dtw_plus_match"]["median_ae_ms"] is None
    assert methods["dtw_plus_match"]["rmse_ms"] is None
    assert methods["dtw_plus_match"]["p95_ae_ms"] is None
    assert (out_dir / "exp2_alignment.png").is_file()
