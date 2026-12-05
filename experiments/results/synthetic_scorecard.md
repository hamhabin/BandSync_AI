# BandSync AI — Synthetic Benchmark Scorecard (SPEC §12 Exp 3 & Robustness)

- `data/split.json` disjoint check: **PASS** (tuning=0, evaluation=0)

## Experiment 3: Deviation Analysis Performance (Synthetic Type A & B, T1–T5)

| Case | Type | Condition | Expected Tempo (%) | Measured Tempo (%) | Tempo Err (%p) | MAE (ms) | RMSE (ms) | SD (ms) | Coverage | Notes | Gate |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| `T1_identical` | A | ref vs ref (r=1.00) | 0.00 | -0.00 | 0.000 | 0.00 | 0.00 | 0.00 | 1.000 | baseline_identity | **PASS** |
| `T2A_global_tempo` | A | global r=1.05 (-4.76%) | -4.76 | -4.76 | 0.004 | 3.92 | 5.15 | 5.09 | 1.000 | n_matched=128/128 | **PASS** |
| `T2B_time_stretch` | B | time_stretch rate=1/1.05 (-4.76%) | -4.76 | -4.77 | 0.004 | 6.71 | 9.36 | 9.35 | 1.000 | n_matched=64/64 | **PASS** |
| `T3_section_tempo` | A | bars 1-8 r=1.00 / bars 9-16 r=1.10 | -4.76 | -4.75 | 0.132 | 1.97 | 5.03 | 4.90 | 1.000 | S1=0.0%/S2=-9.09%; max_win_err=0.132%p | **PASS** |
| `T4_hit_shifts` | A | 10 shifted hits (±40ms) | 0.00 | 0.01 | 0.013 | 6.35 | 16.06 | 16.06 | 1.000 | shifted_mae=0.63ms; shifted_max_err=0.63ms; unshifted_max=0.00ms | **PASS** |
| `T5_boundary_odd` | A | r=1.05 pad=odd | -4.76 | -4.76 | 0.004 | 3.83 | 5.09 | 5.04 | 1.000 | edge_2bar_mae=5.35ms | **PASS** |
| `T5_boundary_reflect` | A | r=1.05 pad=reflect | -4.76 | -4.76 | 0.004 | 10.18 | 22.89 | 22.89 | 1.000 | edge_2bar_mae=30.75ms | **FAIL** |

## Experiment 5: Robustness & Count-In Sensitivity (T6 & T7)

| Case | Mode | MAE (ms) | RMSE (ms) | SD (ms) | Coverage | Tempo Dev (%) | |ΔMAE| (ms) | |ΔTempo| (%p) | Gate |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| `clean_baseline` | standard | 3.38 | 4.79 | 4.79 | 1.000 | -4.76 | 0.00 | 0.000 | **PASS** |
| `gain_minus12db` | standard | 3.38 | 4.79 | 4.79 | 1.000 | -4.76 | 0.00 | 0.000 | **PASS** |
| `noise_snr30db` | standard | 3.31 | 4.74 | 4.74 | 1.000 | -4.78 | 0.07 | 0.019 | **PASS** |
| `leading_silence_2s` | standard | 3.33 | 4.72 | 4.72 | 1.000 | -4.76 | 0.04 | 0.001 | **PASS** |
| `stick_countin_4` | subseq | 2.67 | 4.24 | 4.21 | 0.992 | -4.76 | 0.70 | 0.005 | **PASS** |
| `t6_silence_countin_subseq` | subseq | 2.70 | 4.28 | 4.25 | 0.992 | -4.75 | 0.68 | 0.005 | **PASS** |
| `t6_silence_countin_manual` | perf_start | 3.45 | 4.93 | 4.93 | 1.000 | -4.76 | 0.07 | 0.004 | **PASS** |
| `combined_all_stress` | subseq | 2.63 | 4.18 | 4.15 | 0.992 | -4.76 | 0.75 | 0.001 | **PASS** |

## Generated Artifacts
- `experiments/results/exp3_summary.csv`
- `experiments/results/exp3_t3_windows.csv`
- `experiments/results/exp3_t4_hits.csv`
- `experiments/results/exp3_t3_tempo.png`
- `experiments/results/exp3_t4_timing.png`
- `experiments/results/exp3_t5_boundary.png`
- `experiments/results/exp5_robustness.csv`
- `experiments/results/exp5_robustness.png`
