"""SPEC.md §7 & §11 T9: FastAPI /health, /analyze contract, 400 errors, and 3-min WAV benchmark."""

from __future__ import annotations

import io
import time

import numpy as np
import pytest
import soundfile as sf
from fastapi.testclient import TestClient

from api.main import app
from engine.config import DEFAULT_CONFIG
from engine.schema import AnalyzeResult
from synth.generate import generate_type_a


def _to_wav_bytes(y: np.ndarray, sr: int = DEFAULT_CONFIG.sr) -> bytes:
    buf = io.BytesIO()
    sf.write(buf, y, sr, format="WAV")
    return buf.getvalue()


def test_health_endpoint_and_cors() -> None:
    """GET /health returns {'ok': true} and allows Vite localhost:5173 origin."""
    with TestClient(app) as client:
        resp = client.get("/health", headers={"Origin": "http://localhost:5173"})
    assert resp.status_code == 200
    assert resp.json() == {"ok": True}
    assert resp.headers.get("access-control-allow-origin") == "http://localhost:5173"


def test_analyze_short_wav_and_overrides() -> None:
    """POST /analyze returns validated AnalyzeResult JSON and supports param overrides."""
    y_ref, y_perf, _ = generate_type_a(bpm=120.0, n_bars=8, subdivision=2, global_r=1.05, seed=901)
    ref_bytes = _to_wav_bytes(y_ref)
    perf_bytes = _to_wav_bytes(y_perf)

    with TestClient(app) as client:
        resp = client.post(
            "/analyze",
            files={
                "reference": ("ref.wav", ref_bytes, "audio/wav"),
                "performance": ("take1.wav", perf_bytes, "audio/wav"),
            },
            data={"match_window_ms": "65", "use_subseq": "false"},
        )

    assert resp.status_code == 200, resp.text
    parsed = AnalyzeResult.model_validate(resp.json())
    assert parsed.meta.ref.filename == "ref.wav"
    assert parsed.meta.perf.filename == "take1.wav"
    assert parsed.meta.params["match_window_ms"] == 65.0
    assert parsed.summary.coverage > 0.9
    assert parsed.summary.tempo_dev_pct is not None
    assert abs(parsed.summary.tempo_dev_pct - (-4.7619)) < 1.0


def test_analyze_returns_400_on_empty_corrupt_and_invalid_range() -> None:
    """SPEC §7: empty audio, corrupted audio, or invalid range returns HTTP 400 with detail."""
    y_ref, _, _ = generate_type_a(bpm=120.0, n_bars=4, subdivision=1, global_r=1.0, seed=902)
    valid_bytes = _to_wav_bytes(y_ref)

    with TestClient(app) as client:
        # 1. Empty performance file
        r_empty = client.post(
            "/analyze",
            files={
                "reference": ("ref.wav", valid_bytes, "audio/wav"),
                "performance": ("empty.wav", b"", "audio/wav"),
            },
        )
        assert r_empty.status_code == 400
        assert "empty" in r_empty.json()["detail"].lower()

        # 2. Corrupted bytes (N2: original uploaded filename should appear in 400 detail)
        r_corrupt = client.post(
            "/analyze",
            files={
                "reference": ("ref.wav", valid_bytes, "audio/wav"),
                "performance": ("my_broken_take.wav", b"not-a-valid-wav-payload", "audio/wav"),
            },
        )
        assert r_corrupt.status_code == 400
        assert "my_broken_take.wav" in r_corrupt.json()["detail"]

        # 3. Invalid range (ref_start >= ref_end)
        r_range = client.post(
            "/analyze",
            files={
                "reference": ("ref.wav", valid_bytes, "audio/wav"),
                "performance": ("perf.wav", valid_bytes, "audio/wav"),
            },
            data={"ref_start": "5.0", "ref_end": "2.0"},
        )
        assert r_range.status_code == 400
        assert "end_sec" in r_range.json()["detail"]

        # 4. B2: Non-finite analysis ranges (inf / nan) must return 400, never 500
        for bad_range in ({"ref_end": "inf"}, {"ref_start": "nan"}):
            r_nf = client.post(
                "/analyze",
                files={
                    "reference": ("ref.wav", valid_bytes, "audio/wav"),
                    "performance": ("perf.wav", valid_bytes, "audio/wav"),
                },
                data=bad_range,
            )
            assert r_nf.status_code == 400, f"{bad_range}: {r_nf.status_code} {r_nf.text}"
            assert "finite" in r_nf.json()["detail"].lower()

        # 5. B1: Invalid / non-finite parameter overrides must return 400, never 200 or 500
        bad_param_cases = [
            {"match_window_ms": "-10"},
            {"match_window_ms": "inf"},
            {"tempo_win_bars": "0"},
            {"tempo_win_bars": "10"},
            {"tempo_hop_bars": "0"},
            {"min_coverage": "2.5"},
            {"beats_per_bar": "0"},
            {"flag_delta_ms": "-5"},
            {"flag_tempo_pct": "0"},
        ]
        for bad_params in bad_param_cases:
            r_bp = client.post(
                "/analyze",
                files={
                    "reference": ("ref.wav", valid_bytes, "audio/wav"),
                    "performance": ("perf.wav", valid_bytes, "audio/wav"),
                },
                data=bad_params,
            )
            assert r_bp.status_code == 400, f"{bad_params}: {r_bp.status_code} {r_bp.text}"


@pytest.mark.slow
def test_t9_api_three_minute_wav_under_30s() -> None:
    """T9 (SPEC §11): two 3-minute WAV files -> 200 OK, schema valid, < 30s locally."""
    # 90 bars at 120 BPM = 180 seconds (3 minutes)
    y_ref, y_perf, _ = generate_type_a(bpm=120.0, n_bars=90, subdivision=1, global_r=1.05, seed=909)
    ref_bytes = _to_wav_bytes(y_ref)
    perf_bytes = _to_wav_bytes(y_perf)

    with TestClient(app) as client:
        t0 = time.perf_counter()
        resp = client.post(
            "/analyze",
            files={
                "reference": ("ref_3min.wav", ref_bytes, "audio/wav"),
                "performance": ("perf_3min.wav", perf_bytes, "audio/wav"),
            },
        )
        elapsed = time.perf_counter() - t0

    assert resp.status_code == 200, resp.text
    parsed = AnalyzeResult.model_validate(resp.json())
    print(
        f"\n[T9 3-min WAV API] elapsed={elapsed:.2f}s | "
        f"tempo_dev={parsed.summary.tempo_dev_pct:.2f}% | "
        f"mae={parsed.summary.mae_ms:.2f}ms | cov={parsed.summary.coverage:.3f}"
    )
    assert elapsed < 30.0, f"T9 took {elapsed:.2f}s (>= 30s budget)"
    assert parsed.summary.coverage > 0.9
