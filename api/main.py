"""FastAPI backend server for BandSync AI (SPEC.md §7)."""

from __future__ import annotations

import json
import logging
import os
import shutil
import tempfile
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

import numpy as np
import soundfile as sf
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import ValidationError

from api.feedback import (
    FeedbackConfigError,
    FeedbackResponse,
    FeedbackUpstreamError,
    generate_feedback,
)
from engine.config import DEFAULT_CONFIG
from engine.features import preview_reference_bars
from engine.io import AudioLoadError
from engine.pipeline import analyze
from engine.schema import AnalyzeResult, BarsPreviewResponse

logger = logging.getLogger(__name__)

ALLOWED_ORIGINS = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
]
ALLOWED_SUFFIXES = {".wav", ".mp3", ".flac", ".m4a", ".ogg", ".aac"}


def _warmup_engine() -> None:
    """Trigger one-time librosa/numba JIT compilation at server startup (avoids cold T9 penalty)."""
    sr = DEFAULT_CONFIG.sr
    # 2.5s duration avoids librosa n_fft=1024 short-signal warning during CQT warmup
    t = np.linspace(0.0, 2.5, int(sr * 2.5), endpoint=False, dtype=np.float32)
    y = (0.6 * np.sin(2.0 * np.pi * 220.0 * t) * np.exp(-3.0 * (t % 0.5))).astype(np.float32)
    with tempfile.TemporaryDirectory(prefix="bandsync_warmup_") as tmp_dir:
        tmp_path = Path(tmp_dir) / "warmup.wav"
        sf.write(str(tmp_path), y, sr)
        analyze(tmp_path, tmp_path)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    if os.getenv("BANDSYNC_SKIP_WARMUP", "0") != "1":
        try:
            _warmup_engine()
        except Exception as exc:
            logger.warning("Engine warmup failed: %s", exc)
    yield


app = FastAPI(
    title="BandSync AI API",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _safe_suffix(filename: str | None) -> str:
    if not filename:
        return ".wav"
    ext = Path(filename).suffix.lower()
    return ext if ext in ALLOWED_SUFFIXES else ".wav"


def _save_upload(upload: UploadFile, dest: Path, label: str) -> None:
    upload.file.seek(0)
    with dest.open("wb") as out_f:
        shutil.copyfileobj(upload.file, out_f)
    if dest.stat().st_size == 0:
        raise HTTPException(status_code=400, detail=f"Uploaded {label} audio file is empty.")


@app.get("/health")
def health() -> dict[str, bool]:
    """Liveness check (SPEC.md §7)."""
    return {"ok": True}


@app.post("/bars/preview", response_model=BarsPreviewResponse)
def preview_bars(
    reference: UploadFile = File(...),  # noqa: B008
    beats_per_bar: int | None = Form(default=None),
    bpm_override: float | None = Form(default=None),
    bar1_start_sec: float | None = Form(default=None),
) -> BarsPreviewResponse:
    """Preview reference bar boundaries in original audio coordinates (Issue #4)."""
    ref_name = Path(reference.filename).name if reference.filename else "reference.wav"
    try:
        try:
            cfg = DEFAULT_CONFIG.with_overrides(beats_per_bar=beats_per_bar)
        except (ValidationError, ValueError) as exc:
            raise HTTPException(
                status_code=400, detail=f"Invalid preview parameter: {exc}"
            ) from exc

        with tempfile.TemporaryDirectory(prefix="bandsync_preview_") as tmp_dir:
            ref_path = Path(tmp_dir) / f"ref{_safe_suffix(ref_name)}"
            _save_upload(reference, ref_path, label="reference")
            ref_track, bpm_ref, bars = preview_reference_bars(
                ref_path,
                cfg,
                bpm_override=bpm_override,
                bar1_start_sec=bar1_start_sec,
                filename=ref_name,
            )
            return BarsPreviewResponse(
                filename=ref_track.filename,
                duration_sec=ref_track.duration_sec,
                offset_sec=ref_track.offset_sec,
                bpm_ref=bpm_ref,
                beats_per_bar=cfg.beats_per_bar,
                bars=bars,
            )
    except HTTPException:
        raise
    except (AudioLoadError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        try:
            reference.file.close()
        except Exception:
            pass


def _parse_exclude_ranges(raw: str | None) -> list[tuple[float, float]] | None:
    if raw is None or not raw.strip():
        return None
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(
            status_code=400, detail=f"Invalid exclude_ref_ranges JSON: {exc}"
        ) from exc
    if not isinstance(parsed, list):
        raise HTTPException(
            status_code=400, detail="exclude_ref_ranges must be a JSON list of [start, end] pairs."
        )
    ranges: list[tuple[float, float]] = []
    for item in parsed:
        if not isinstance(item, list | tuple) or len(item) != 2:
            raise HTTPException(
                status_code=400,
                detail="Each exclude_ref_ranges item must be a [start_sec, end_sec] pair.",
            )
        try:
            s_val, e_val = float(item[0]), float(item[1])
        except (TypeError, ValueError) as exc:
            raise HTTPException(
                status_code=400, detail=f"Invalid numeric value in exclude_ref_ranges: {exc}"
            ) from exc
        ranges.append((s_val, e_val))
    return ranges


@app.post("/analyze", response_model=AnalyzeResult)
def analyze_audio(
    reference: UploadFile = File(...),  # noqa: B008
    performance: UploadFile = File(...),  # noqa: B008
    ref_start: float | None = Form(default=None),
    ref_end: float | None = Form(default=None),
    ref_bar_start: int | None = Form(default=None),
    ref_bar_end: int | None = Form(default=None),
    perf_start: float | None = Form(default=None),
    perf_end: float | None = Form(default=None),
    use_subseq: bool = Form(default=False),
    bpm_override: float | None = Form(default=None),
    bar1_start_sec: float | None = Form(default=None),
    exclude_ref_ranges: str | None = Form(default=None),
    auto_exclude_arrangement: bool = Form(default=True),
    match_window_ms: float | None = Form(default=None),
    trend_pad_mode: Literal["reflect", "odd"] | None = Form(default=None),
    flag_delta_ms: float | None = Form(default=None),
    flag_tempo_pct: float | None = Form(default=None),
    min_coverage: float | None = Form(default=None),
    beats_per_bar: int | None = Form(default=None),
    tempo_win_bars: int | None = Form(default=None),
    tempo_hop_bars: int | None = Form(default=None),
) -> AnalyzeResult:
    """Analyze reference vs performance audio and return SPEC §6 JSON.

    Implemented as a synchronous `def` route so FastAPI runs CPU-bound librosa work
    in its worker threadpool without blocking the asyncio event loop.
    """
    ref_name = Path(reference.filename).name if reference.filename else "reference.wav"
    perf_name = Path(performance.filename).name if performance.filename else "performance.wav"

    try:
        try:
            cfg = DEFAULT_CONFIG.with_overrides(
                match_window_ms=match_window_ms,
                trend_pad_mode=trend_pad_mode,
                flag_delta_ms=flag_delta_ms,
                flag_tempo_pct=flag_tempo_pct,
                min_coverage=min_coverage,
                beats_per_bar=beats_per_bar,
                tempo_win_bars=tempo_win_bars,
                tempo_hop_bars=tempo_hop_bars,
            )
        except (ValidationError, ValueError) as exc:
            raise HTTPException(
                status_code=400, detail=f"Invalid analysis parameter: {exc}"
            ) from exc

        with tempfile.TemporaryDirectory(prefix="bandsync_") as tmp_dir:
            tmp_root = Path(tmp_dir)
            ref_path = tmp_root / f"ref{_safe_suffix(ref_name)}"
            perf_path = tmp_root / f"perf{_safe_suffix(perf_name)}"

            _save_upload(reference, ref_path, label="reference")
            _save_upload(performance, perf_path, label="performance")

            parsed_excludes = _parse_exclude_ranges(exclude_ref_ranges)
            return analyze(
                ref_path,
                perf_path,
                config=cfg,
                ref_start=ref_start,
                ref_end=ref_end,
                perf_start=perf_start,
                perf_end=perf_end,
                use_subseq=use_subseq,
                ref_filename=ref_name,
                perf_filename=perf_name,
                ref_bar_start=ref_bar_start,
                ref_bar_end=ref_bar_end,
                bpm_override=bpm_override,
                bar1_start_sec=bar1_start_sec,
                exclude_ref_ranges=parsed_excludes,
                auto_exclude_arrangement=auto_exclude_arrangement,
            )
    except HTTPException:
        raise
    except (AudioLoadError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    finally:
        for upload in (reference, performance):
            try:
                upload.file.close()
            except Exception:
                pass


@app.post("/feedback", response_model=FeedbackResponse)
def feedback_from_analysis(analysis: AnalyzeResult) -> FeedbackResponse:
    """Generate SPEC §9 Korean coaching feedback from /analyze JSON (P1-1)."""
    try:
        return generate_feedback(analysis)
    except FeedbackConfigError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except FeedbackUpstreamError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
