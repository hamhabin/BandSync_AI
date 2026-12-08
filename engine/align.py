"""Coarse DTW alignment and monotonic reference-to-performance time mapping (SPEC.md §5.3)."""

from __future__ import annotations

from dataclasses import dataclass

import librosa
import numpy as np

from engine.config import AnalysisConfig

_EPS = 1e-8


@dataclass(frozen=True)
class DtwAlignment:
    """Coarse warping path in analysis-local seconds (strictly start -> end)."""

    t_ref_path: np.ndarray  # shape (P,), non-decreasing seconds
    t_perf_path: np.ndarray  # shape (P,), non-decreasing seconds
    step_costs: np.ndarray  # shape (P,), local cosine distance in [0, 2]
    used_subseq: bool
    warnings: list[str]


def build_dtw_features(
    chroma: np.ndarray,
    onset_env: np.ndarray,
    onset_w: float,
) -> np.ndarray:
    """Build (13, T) feature matrix: [L2-norm chroma(12); onset_w * norm_onset(1)].

    Safely guards silent / zero-norm frames so cosine distance in DTW never yields NaN.
    """
    n_frames = min(chroma.shape[1], onset_env.shape[0])
    if n_frames == 0:
        raise ValueError("Cannot build DTW features from 0 frames.")

    c = np.asarray(chroma[:, :n_frames], dtype=np.float64)
    c = np.nan_to_num(c, nan=0.0, posinf=0.0, neginf=0.0)
    norms = np.linalg.norm(c, axis=0, keepdims=True)
    zero_mask = (norms < _EPS).reshape(-1)
    safe_norms = np.where(norms < _EPS, 1.0, norms)
    c_norm = c / safe_norms
    if np.any(zero_mask):
        # Assign unit-norm uniform vector to silent frames to prevent 0/0 cosine NaN
        c_norm[:, zero_mask] = 1.0 / np.sqrt(12.0)

    o = np.asarray(onset_env[:n_frames], dtype=np.float64)
    o = np.nan_to_num(o, nan=0.0, posinf=0.0, neginf=0.0)
    o = np.maximum(o, 0.0)
    o_max = float(np.max(o))
    if o_max > _EPS:
        o = o / o_max
    o_scaled = o * float(onset_w)

    feat = np.vstack([c_norm, o_scaled[np.newaxis, :]])
    # Final safety guard on total column norm
    col_norms = np.linalg.norm(feat, axis=0)
    bad_cols = (~np.isfinite(col_norms)) | (col_norms < _EPS)
    if np.any(bad_cols):
        feat[:, bad_cols] = 0.0
        feat[:12, bad_cols] = 1.0 / np.sqrt(12.0)

    return feat


def align_dtw(
    ref_feat: np.ndarray,
    perf_feat: np.ndarray,
    config: AnalysisConfig,
    *,
    use_subseq: bool = False,
) -> DtwAlignment:
    """Run cosine DTW (full or bidirectional subsequence) and return start->end path in seconds."""
    warnings: list[str] = []
    effective_subseq = bool(use_subseq)

    # Support bidirectional subsequence DTW: librosa subseq=True requires X.shape[1] <= Y.shape[1]
    if effective_subseq and ref_feat.shape[1] > perf_feat.shape[1]:
        _, wp = librosa.sequence.dtw(
            X=perf_feat,
            Y=ref_feat,
            metric="cosine",
            subseq=True,
        )
        wp_fwd = wp[::-1]
        ref_frames = wp_fwd[:, 1]
        perf_frames = wp_fwd[:, 0]
    else:
        _, wp = librosa.sequence.dtw(
            X=ref_feat,
            Y=perf_feat,
            metric="cosine",
            subseq=effective_subseq,
        )
        # librosa returns warping path in end -> start order; reverse to start -> end
        wp_fwd = wp[::-1]
        ref_frames = wp_fwd[:, 0]
        perf_frames = wp_fwd[:, 1]

    r_vecs = ref_feat[:, ref_frames]
    p_vecs = perf_feat[:, perf_frames]
    r_norm = np.linalg.norm(r_vecs, axis=0)
    p_norm = np.linalg.norm(p_vecs, axis=0)
    dot = np.sum(r_vecs * p_vecs, axis=0)
    cos_sim = dot / np.maximum(r_norm * p_norm, _EPS)
    step_costs = np.clip(1.0 - cos_sim, 0.0, 2.0).astype(np.float64)

    t_ref_path = librosa.frames_to_time(ref_frames, sr=config.sr, hop_length=config.dtw_hop).astype(
        np.float64
    )
    t_perf_path = librosa.frames_to_time(
        perf_frames, sr=config.sr, hop_length=config.dtw_hop
    ).astype(np.float64)

    return DtwAlignment(
        t_ref_path=t_ref_path,
        t_perf_path=t_perf_path,
        step_costs=step_costs,
        used_subseq=effective_subseq,
        warnings=warnings,
    )


def map_ref_to_perf(
    t_ref_query: np.ndarray | float,
    t_ref_path: np.ndarray,
    t_perf_path: np.ndarray,
) -> np.ndarray:
    """Monotonically interpolate `t_ref -> t_perf` from DTW path (averaging duplicate t_ref)."""
    if t_ref_path.size == 0 or t_perf_path.size == 0:
        return np.asarray(t_ref_query, dtype=np.float64)

    # Aggregate duplicate t_ref values by taking the mean of their corresponding t_perf values
    unique_x, inverse = np.unique(t_ref_path, return_inverse=True)
    sums = np.bincount(inverse, weights=t_perf_path)
    counts = np.bincount(inverse)
    unique_y = sums / np.maximum(counts, 1)

    # Guarantee monotonic non-decreasing mapping
    unique_y = np.maximum.accumulate(unique_y)

    query = np.asarray(t_ref_query, dtype=np.float64)
    return np.interp(query, unique_x, unique_y)
