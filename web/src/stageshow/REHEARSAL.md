# BandSync AI — Stageshow Rehearsal Notes

## 1. Gold References & Scenes
- **`HeroSyncDemo.tsx`**: Modeled on `examples/hero-demo` + `examples/static-card` (Pinned bottom-bleed window with left-straddling diagnosis satellite over sidebar chrome; 4-beat sync-zoom & caused reset loop).
- **`BentoShowcase.tsx`**: Modeled on `examples/bento` + `examples/ai-chat` (5-tile Hero-and-strip Bento grid: 1 Hero UI window, 1 Dark Stat `5.8ms`, 1 Streaming Korean AI reference feedback component without sparkles/purple, 1 Multi-take MAE Meter component, 1 Subseq DTW -> Onset 1:1 -> LIS Connector diagram).
- **`ReadingGuideDemo.tsx`**: Modeled on `examples/chart-scrub` (Single smooth crosshair scrub across bars 1–8 reading out Tempo Deviation `%` and pure Timing Deviation `δ ms` simultaneously).
- **`bandsync-look.css`**: Maps BandSync AI's Warm-Blush Monochrome Editorial tokens (`#faf0ef`, `#ffffff`, `#111113`, `#e4dad9`, `#dc2626`, `#b45309`, `BusanDandiGothic`, `JetBrains Mono`) to `--ss-*`.

## 2. Rehearsal Captures & Fixes Applied
Captured at 2x scale in headless Chrome (`vite preview --host 127.0.0.1 --port 4177`):
- `/?` (1440×900): Confirmed 100vh giant `BAND SYNC AI` poster + glossy spinning LP preserved intact with `기능 미리보기 ↓` scroll cue.
- `/?capture=hero` (960×480 wide & 390×480 compact):
  - Fixed `<Chart>` initial wipe-in clipping under virtualized/fast capture by adding `animateIn={false}` for already-rendered dashboard scenes and lazy `t0` rAF initialization in `kit/chart.tsx`.
  - Tightened wide window (`left: 136px; width: 720px`) so all real controls (`전체 1–8마디`, `문제 구간 2`, `3–6마디` badges & `MAE 54ms`) stay 100% whole inside the 24px gutter with only filler bleeding at bottom.
  - Adjusted cursor click target to open middle space (`x: 0.48`) so cursor never covers text.
  - Adjusted compact 358px layout spacing so the bottom satellite card never covers the focal `3–6마디` row.
- `/?capture=bento` (1120×760):
  - Fixed dark Stat tile (`5.8ms`) contrast & mid-roll opacity so `5.8ms` renders crisp `#ffffff` + amber `ms` on `#111113` with `white-space: nowrap`.
  - Balanced Pipeline diagram vertical padding.
- `/?capture=guide` (700×310): Verified full tempo curve + discrete delta scatter dots + synchronized readouts.
- `/?capture=dashboard` (1440×1040): Applied `craft.md` visual polish (`tabular-nums`, refined panel/card borders, fixed `?` InfoTip wrapping in the Coverage card).

## 3. Verification Limits
- Automated `stageshow/scripts/film.mjs --gate` requires installing `playwright-core` inside the skill folder; instead, all wide (960–1440px) and phone (390px) frames were rendered via headless Chrome against the production Vite build and inspected visually, alongside `tsc -b --noEmit` and `vite build`.
