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
from engine.schema import AnalyzeResult, BarsPreviewResponse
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


def test_bars_preview_and_analyze_by_bar_range() -> None:
    """Issue #4: POST /bars/preview and POST /analyze with ref_bar_start/ref_bar_end."""
    y_ref, y_perf, _ = generate_type_a(bpm=120.0, n_bars=12, subdivision=2, global_r=1.0, seed=903)
    ref_bytes = _to_wav_bytes(y_ref)
    perf_bytes = _to_wav_bytes(y_perf)

    with TestClient(app) as client:
        r_prev = client.post(
            "/bars/preview",
            files={"reference": ("ref.wav", ref_bytes, "audio/wav")},
            data={"beats_per_bar": "4", "bpm_override": "120"},
        )
        assert r_prev.status_code == 200, r_prev.text
        preview = BarsPreviewResponse.model_validate(r_prev.json())
        assert preview.beats_per_bar == 4
        assert preview.bpm_ref == pytest.approx(120.0)
        assert len(preview.bars) >= 8

        bar5 = next(b for b in preview.bars if b.bar == 5)
        bar8 = next(b for b in preview.bars if b.bar == 8)

        r_ana = client.post(
            "/analyze",
            files={
                "reference": ("ref.wav", ref_bytes, "audio/wav"),
                "performance": ("perf.wav", perf_bytes, "audio/wav"),
            },
            data={
                "ref_bar_start": "5",
                "ref_bar_end": "8",
                "perf_start": str(bar5.ref_start),
                "perf_end": str(bar8.ref_end),
            },
        )
        assert r_ana.status_code == 200, r_ana.text
        parsed = AnalyzeResult.model_validate(r_ana.json())
        assert parsed.bars[0].bar == 5
        assert parsed.bars[-1].bar == 8
        assert parsed.sections[0].bar_start == 5

        # Invalid preview / bar-range inputs must return 400
        r_bad_prev = client.post(
            "/bars/preview",
            files={"reference": ("ref.wav", ref_bytes, "audio/wav")},
            data={"bpm_override": "-10"},
        )
        assert r_bad_prev.status_code == 400

        r_conflict = client.post(
            "/analyze",
            files={
                "reference": ("ref.wav", ref_bytes, "audio/wav"),
                "performance": ("perf.wav", perf_bytes, "audio/wav"),
            },
            data={"ref_start": "1.0", "ref_bar_start": "2"},
        )
        assert r_conflict.status_code == 400

        r_oob = client.post(
            "/analyze",
            files={
                "reference": ("ref.wav", ref_bytes, "audio/wav"),
                "performance": ("perf.wav", perf_bytes, "audio/wav"),
            },
            data={"ref_bar_start": "999"},
        )
        assert r_oob.status_code == 400


def test_analyze_exclude_ref_ranges_and_validation() -> None:
    """Issue #3: POST /analyze accepts exclude_ref_ranges JSON and rejects invalid payloads."""
    y_ref, y_perf, _ = generate_type_a(bpm=120.0, n_bars=12, subdivision=2, global_r=1.0, seed=904)
    ref_bytes = _to_wav_bytes(y_ref)
    perf_bytes = _to_wav_bytes(y_perf)

    with TestClient(app) as client:
        r_ok = client.post(
            "/analyze",
            files={
                "reference": ("ref.wav", ref_bytes, "audio/wav"),
                "performance": ("perf.wav", perf_bytes, "audio/wav"),
            },
            data={"exclude_ref_ranges": "[[6.0, 12.0]]"},
        )
        assert r_ok.status_code == 200, r_ok.text
        parsed = AnalyzeResult.model_validate(r_ok.json())
        assert any("arrangement_diff" in sec.flags for sec in parsed.sections)

        for bad_excl in ("not-json", "[[10.0, 5.0]]", "[[1.0]]"):
            r_bad = client.post(
                "/analyze",
                files={
                    "reference": ("ref.wav", ref_bytes, "audio/wav"),
                    "performance": ("perf.wav", perf_bytes, "audio/wav"),
                },
                data={"exclude_ref_ranges": bad_excl},
            )
            assert r_bad.status_code == 400, f"{bad_excl}: {r_bad.status_code} {r_bad.text}"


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
