"""Procedural percussive & pitched hit synthesis (zero external WAV assets required)."""

from __future__ import annotations

import numpy as np


def _apply_fade_out(sig: np.ndarray, sr: int, fade_sec: float = 0.010) -> np.ndarray:
    """Apply a smooth cosine fade-out at the buffer end to avoid artificial step clicks."""
    n_fade = min(len(sig) // 2, max(1, int(sr * fade_sec)))
    if n_fade > 0:
        window = 0.5 * (1.0 + np.cos(np.linspace(0.0, np.pi, n_fade)))
        sig[-n_fade:] *= window
    return sig


def make_kick(sr: int = 22050, duration: float = 0.14) -> np.ndarray:
    """Punchy kick with crisp attack click and exponential pitch drop (160Hz -> 52Hz)."""
    n = int(sr * duration)
    t = np.arange(n, dtype=np.float64) / sr
    freq = 52.0 + 110.0 * np.exp(-t * 38.0)
    phase = 2.0 * np.pi * np.cumsum(freq) / sr
    body = np.sin(phase) * np.exp(-t * 22.0)
    click = np.sin(2.0 * np.pi * 1200.0 * t) * np.exp(-t * 250.0) * 0.45
    sig = body + click
    # 1ms linear fade-in to avoid DC click, keep onset super sharp
    attack = max(1, int(sr * 0.001))
    sig[:attack] *= np.linspace(0.0, 1.0, attack)
    sig = _apply_fade_out(sig, sr, fade_sec=0.015)
    return (sig / (np.max(np.abs(sig)) + 1e-12)).astype(np.float32)


def make_snare(sr: int = 22050, duration: float = 0.12, seed: int = 101) -> np.ndarray:
    """Crisp snare: 195Hz shell tone + deterministic filtered noise burst."""
    rng = np.random.default_rng(seed)
    n = int(sr * duration)
    t = np.arange(n, dtype=np.float64) / sr
    tone = np.sin(2.0 * np.pi * 195.0 * t) * np.exp(-t * 32.0) * 0.65
    noise = rng.standard_normal(n)
    # Simple first-order high-pass emphasis on noise
    hp_noise = np.diff(noise, prepend=0.0) * np.exp(-t * 26.0) * 0.85
    sig = tone + hp_noise
    attack = max(1, int(sr * 0.001))
    sig[:attack] *= np.linspace(0.0, 1.0, attack)
    sig = _apply_fade_out(sig, sr, fade_sec=0.015)
    return (sig / (np.max(np.abs(sig)) + 1e-12)).astype(np.float32)


def make_hihat(sr: int = 22050, duration: float = 0.045, seed: int = 202) -> np.ndarray:
    """Short metallic closed hi-hat for sharp high-frequency transients."""
    rng = np.random.default_rng(seed)
    n = int(sr * duration)
    t = np.arange(n, dtype=np.float64) / sr
    noise = rng.standard_normal(n)
    # Double-differentiated high-pass emphasis
    hp = np.diff(np.diff(noise, prepend=0.0), prepend=0.0)
    sig = hp * np.exp(-t * 85.0)
    attack = max(1, int(sr * 0.0005))
    sig[:attack] *= np.linspace(0.0, 1.0, attack)
    sig = _apply_fade_out(sig, sr, fade_sec=0.008)
    return (sig / (np.max(np.abs(sig)) + 1e-12)).astype(np.float32)


def make_stick_click(sr: int = 22050, duration: float = 0.035, seed: int = 303) -> np.ndarray:
    """Dry drumstick count-in click (woody 1.8kHz + 3.1kHz burst)."""
    rng = np.random.default_rng(seed)
    n = int(sr * duration)
    t = np.arange(n, dtype=np.float64) / sr
    tone = (
        np.sin(2.0 * np.pi * 1850.0 * t) * 0.7
        + np.sin(2.0 * np.pi * 3120.0 * t) * 0.4
        + rng.standard_normal(n) * 0.15
    )
    sig = _apply_fade_out(tone * np.exp(-t * 110.0), sr, fade_sec=0.006)
    return (sig / (np.max(np.abs(sig)) + 1e-12)).astype(np.float32)


def make_chord_pluck(
    midi_notes: tuple[int, ...],
    sr: int = 22050,
    duration: float = 0.22,
) -> np.ndarray:
    """Short harmonic chord pluck synced with beat onset to give chroma_cqt clean bar structure."""
    n = int(sr * duration)
    t = np.arange(n, dtype=np.float64) / sr
    sig = np.zeros(n, dtype=np.float64)
    for midi in midi_notes:
        f0 = 440.0 * (2.0 ** ((midi - 69) / 12.0))
        sig += np.sin(2.0 * np.pi * f0 * t) + 0.35 * np.sin(2.0 * np.pi * 2.0 * f0 * t)
    sig *= np.exp(-t * 14.0)
    attack = max(1, int(sr * 0.002))
    sig[:attack] *= np.linspace(0.0, 1.0, attack)
    sig = _apply_fade_out(sig, sr, fade_sec=0.025)
    return (sig / (np.max(np.abs(sig)) + 1e-12)).astype(np.float32)


def mix_sample(buf: np.ndarray, sample: np.ndarray, start_sample: int, gain: float = 1.0) -> None:
    """Add `sample * gain` into `buf` starting at `start_sample` (bounds-safe)."""
    if start_sample >= len(buf):
        return
    if start_sample < 0:
        sample = sample[-start_sample:]
        start_sample = 0
    end = min(len(buf), start_sample + len(sample))
    length = end - start_sample
    if length > 0:
        buf[start_sample:end] += sample[:length] * gain
