"""Unit tests for synth.build_demo_takes (16 kHz resampling, subseq length guard, isolation)."""

from __future__ import annotations

import ast
from pathlib import Path

import librosa
import soundfile as sf

from synth.build_demo_takes import build_demo_takes
from synth.generate import generate_type_a


def test_build_demo_takes_isolation() -> None:
    """synth/build_demo_takes.py must never import engine or api."""
    src = Path(__file__).resolve().parents[1] / "synth" / "build_demo_takes.py"
    tree = ast.parse(src.read_text(encoding="utf-8"))
    forbidden = {"engine", "api", "fastapi", "uvicorn", "starlette", "web", "streamlit"}
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                assert alias.name.split(".")[0] not in forbidden
        elif isinstance(node, ast.ImportFrom) and node.module:
            assert node.module.split(".")[0] not in forbidden


def test_build_demo_takes_resamples_16k_and_guards_subseq(tmp_path: Path) -> None:
    """16 kHz input must be resampled to 22050 Hz and take2 must stay longer than ref after trim."""
    y_22k, _, _ = generate_type_a(bpm=120.0, n_bars=8, subdivision=1, sr=22050, seed=7)
    y_16k = librosa.resample(y_22k, orig_sr=22050, target_sr=16000)
    src_wav = tmp_path / "source_16k.wav"
    sf.write(str(src_wav), y_16k, 16000)

    out_dir = tmp_path / "out"
    manifest = build_demo_takes(
        src_wav,
        out_dir=out_dir,
        prefix="unit_demo",
        sr=22050,
        start_sec=0.0,
        duration_sec=14.0,
        count_in_bpm=120.0,
        seed=123,
    )

    assert manifest["sr"] == 22050
    assert manifest["takes"]["take2_countin_mixed"]["length_guard_ok"] is True
    assert manifest["takes"]["take2_countin_mixed"]["trimmed_sec"] > manifest["ref_trimmed_sec"]

    for key in ("ref", "take1", "take2", "take3"):
        p = Path(manifest["files"][key])
        assert p.exists()
        info = sf.info(str(p))
        assert info.samplerate == 22050
        assert info.channels == 1

    assert (out_dir / "unit_demo_manifest.json").exists()
