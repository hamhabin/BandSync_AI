"""Shared Pydantic output contract for engine.pipeline.analyze(), API /analyze, tests, and web/."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

SectionFlag = Literal["timing", "tempo", "low_coverage", "no_onsets", "arrangement_diff"]
ArrangementDiffKind = Literal["ref_only", "perf_only", "mismatch"]


class AudioTrackMeta(BaseModel):
    model_config = ConfigDict(extra="forbid")

    filename: str
    duration_sec: float = Field(ge=0.0)
    offset_sec: float = Field(ge=0.0, description="Trimmed leading silence length in seconds")
    range: tuple[float, float] = Field(
        description="Analyzed [start_sec, end_sec] in original audio coordinates"
    )


class AnalysisMeta(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: str = "0.1.0"
    params: dict[str, Any]
    ref: AudioTrackMeta
    perf: AudioTrackMeta
    bpm_ref: float = Field(gt=0.0)
    fadeout_ref_sec: float | None = Field(default=None, ge=0.0)


class SummaryMetrics(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mae_ms: float | None = Field(default=None, ge=0.0)
    rmse_ms: float | None = Field(default=None, ge=0.0)
    sd_ms: float | None = Field(default=None, ge=0.0)
    coverage: float = Field(ge=0.0, le=1.0)
    tempo_dev_pct: float | None = None
    n_ref_onsets: int = Field(ge=0)
    n_matched: int = Field(ge=0)


class BarBoundary(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bar: int = Field(ge=1)
    ref_start: float = Field(ge=0.0)
    ref_end: float = Field(ge=0.0)


class BarsPreviewResponse(BaseModel):
    """Response contract for POST /bars/preview (Issue #4)."""

    model_config = ConfigDict(extra="forbid")

    filename: str
    duration_sec: float = Field(ge=0.0)
    offset_sec: float = Field(ge=0.0)
    bpm_ref: float = Field(gt=0.0)
    beats_per_bar: int = Field(ge=1)
    bars: list[BarBoundary]


class TempoPoint(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bar_start: int = Field(ge=1)
    bar_end: int = Field(ge=1)
    ref_center_sec: float = Field(ge=0.0)
    r: float | None = None
    tempo_dev_pct: float | None = None


class MatchedEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    i: int = Field(ge=0)
    bar: int = Field(ge=1)
    t_ref: float = Field(ge=0.0)
    t_perf: float = Field(ge=0.0)
    dt_ms: float
    trend_ms: float
    delta_ms: float


class SectionMetrics(BaseModel):
    model_config = ConfigDict(extra="forbid")

    bar_start: int = Field(ge=1)
    bar_end: int = Field(ge=1)
    mae_ms: float | None = Field(default=None, ge=0.0)
    rmse_ms: float | None = Field(default=None, ge=0.0)
    sd_ms: float | None = Field(default=None, ge=0.0)
    coverage: float = Field(ge=0.0, le=1.0)
    tempo_dev_pct: float | None = None
    flags: list[SectionFlag] = Field(default_factory=list)


class ArrangementDiff(BaseModel):
    """Detected arrangement discrepancy between reference and performance (Issue #3)."""

    model_config = ConfigDict(extra="forbid")

    kind: ArrangementDiffKind
    ref_start: float = Field(ge=0.0)
    ref_end: float = Field(ge=0.0)
    perf_start: float = Field(ge=0.0)
    perf_end: float = Field(ge=0.0)
    bar_start: int | None = Field(default=None, ge=1)
    bar_end: int | None = Field(default=None, ge=1)
    detail: str


class AnalyzeResult(BaseModel):
    """Top-level JSON schema matching SPEC.md Section 6."""

    model_config = ConfigDict(extra="forbid")

    meta: AnalysisMeta
    summary: SummaryMetrics
    bars: list[BarBoundary]
    tempo: list[TempoPoint]
    events: list[MatchedEvent]
    unmatched_ref: list[float]
    sections: list[SectionMetrics]
    arrangement_diffs: list[ArrangementDiff] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
