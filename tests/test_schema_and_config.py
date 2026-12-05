"""Contract tests for AnalysisConfig defaults (SPEC §4) and AnalyzeResult schema (SPEC §6)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from engine.config import DEFAULT_CONFIG, AnalysisConfig
from engine.schema import AnalyzeResult

REPO_ROOT = Path(__file__).resolve().parents[1]


def test_default_config_matches_spec_section_4() -> None:
    cfg = DEFAULT_CONFIG
    assert cfg.sr == 22050
    assert cfg.onset_hop == 128
    assert cfg.dtw_hop == 1024
    assert cfg.trim_top_db == 40.0
    assert cfg.onset_w == 1.0
    assert cfg.match_window_ms == 70.0
    assert cfg.beats_per_bar == 4
    assert cfg.tempo_win_bars == 4
    assert cfg.tempo_hop_bars == 1
    assert cfg.trend_win_bars == 4
    assert cfg.trend_pad_mode == "odd"
    assert cfg.sd_ddof == 0
    assert cfg.flag_delta_ms == 50.0
    assert cfg.flag_tempo_pct == 5.0
    assert cfg.min_coverage == 0.6


def test_config_with_overrides_is_immutable() -> None:
    base = AnalysisConfig()
    custom = base.with_overrides(trend_pad_mode="reflect", match_window_ms=60.0, sr=None)
    assert base.trend_pad_mode == "odd"
    assert custom.trend_pad_mode == "reflect"
    assert custom.match_window_ms == 60.0
    assert custom.sr == 22050


def test_config_with_overrides_rejects_invalid_and_non_finite_values() -> None:
    base = AnalysisConfig()
    invalid_cases = [
        {"match_window_ms": -10.0},
        {"match_window_ms": float("inf")},
        {"match_window_ms": float("nan")},
        {"tempo_win_bars": 0},
        {"tempo_win_bars": 10},
        {"tempo_hop_bars": 0},
        {"min_coverage": 1.5},
        {"beats_per_bar": 0},
        {"unknown_param": 123},
    ]
    for kwargs in invalid_cases:
        with pytest.raises(ValidationError):
            base.with_overrides(**kwargs)


def test_sample_fixture_validates_against_analyze_result_schema() -> None:
    fixture_path = REPO_ROOT / "docs" / "fixtures" / "sample_analyze.json"
    assert fixture_path.exists()
    raw = json.loads(fixture_path.read_text(encoding="utf-8"))
    parsed = AnalyzeResult.model_validate(raw)
    assert parsed.meta.version == "0.1.0"
    assert parsed.summary.n_matched <= parsed.summary.n_ref_onsets
    assert len(parsed.sections) == len(parsed.tempo)
    # Round-trip JSON serialization must succeed cleanly
    dumped = json.loads(parsed.model_dump_json())
    assert dumped["meta"]["bpm_ref"] == 120.0
