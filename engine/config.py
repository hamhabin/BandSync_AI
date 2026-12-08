"""Single source of truth for BandSync AI analysis parameters (SPEC.md §4)."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class AnalysisConfig(BaseModel):
    """Default DSP and flagging parameters matching SPEC.md Section 4."""

    model_config = ConfigDict(frozen=True, extra="forbid", allow_inf_nan=False)

    sr: int = Field(default=22050, gt=0, description="Analysis sample rate (Hz)")
    onset_hop: int = Field(
        default=128,
        gt=0,
        description="Onset detection hop length (~5.8ms at 22050Hz)",
    )
    dtw_hop: int = Field(
        default=1024,
        gt=0,
        description="DTW feature hop length (~46ms at 22050Hz, memory bound)",
    )
    trim_top_db: float = Field(default=40.0, gt=0, description="Leading/trailing silence trim (dB)")
    onset_w: float = Field(default=1.0, ge=0.0, description="Onset strength weight in DTW feature")
    match_window_ms: float = Field(
        default=70.0, gt=0.0, description="Precision onset matching search radius (ms)"
    )
    beats_per_bar: int = Field(default=4, ge=1, description="Beats per bar (4/4 default)")
    tempo_win_bars: int = Field(
        default=4, ge=2, le=4, description="Window length in bars for tempo ratio r (2..4)"
    )
    tempo_hop_bars: int = Field(default=1, ge=1, description="Hop length in bars for tempo window")
    trend_win_bars: int = Field(
        default=4, ge=2, description="Moving median window in bars for trend (half on each side)"
    )
    trend_pad_mode: Literal["reflect", "odd"] = Field(
        default="odd", description="Boundary padding mode for trend median ('odd' default per T5)"
    )
    sd_ddof: Literal[0, 1] = Field(default=0, description="Delta degrees of freedom for SD (0=N)")
    flag_delta_ms: float = Field(
        default=50.0, gt=0.0, description="Section MAE(delta) threshold for 'timing' flag (ms)"
    )
    flag_tempo_pct: float = Field(
        default=5.0, gt=0.0, description="Section |tempo_dev_pct| threshold for 'tempo' flag (%)"
    )
    min_coverage: float = Field(
        default=0.6,
        ge=0.0,
        le=1.0,
        description="Minimum alignment coverage before 'low_coverage' flag",
    )
    arrangement_min_diff_sec: float = Field(
        default=3.0,
        gt=0.0,
        le=30.0,
        description="Minimum duration (sec) to report an arrangement discrepancy",
    )
    arrangement_stall_ratio: float = Field(
        default=0.15,
        ge=0.0,
        lt=0.5,
        description="Slope ratio threshold below which DTW path is treated as a stall",
    )
    arrangement_cost_sigma: float = Field(
        default=3.0,
        ge=1.0,
        le=10.0,
        description="MAD multiplier above median cosine cost for mismatch detection",
    )
    arrangement_min_cost: float = Field(
        default=0.35,
        gt=0.0,
        le=1.0,
        description="Minimum smoothed cosine distance floor for mismatch detection",
    )
    fadeout_min_drop_db: float = Field(
        default=12.0,
        gt=0.0,
        le=60.0,
        description="Minimum trailing RMS drop (dB) to detect reference fadeout",
    )

    def with_overrides(self, **kwargs: Any) -> AnalysisConfig:
        """Return a fully validated copy with non-None parameter overrides applied."""
        updates = {k: v for k, v in kwargs.items() if v is not None}
        if not updates:
            return self
        return type(self).model_validate({**self.model_dump(), **updates})

    def to_meta_params(self) -> dict[str, Any]:
        """Return concise parameter summary dict for AnalyzeResult.meta.params."""
        return {
            "sr": self.sr,
            "onset_hop": self.onset_hop,
            "dtw_hop": self.dtw_hop,
            "match_window_ms": self.match_window_ms,
            "trend_pad_mode": self.trend_pad_mode,
            "beats_per_bar": self.beats_per_bar,
            "flag_delta_ms": self.flag_delta_ms,
            "flag_tempo_pct": self.flag_tempo_pct,
            "min_coverage": self.min_coverage,
        }


DEFAULT_CONFIG = AnalysisConfig()
