# BandSync AI

기준 음원(reference)과 밴드 합주 녹음(performance)을 비교해 **구간별 템포 변화(Tempo Deviation %)**와 **템포 흐름을 제거한 순수 타이밍 편차(δ, ms)**를 분리 계산하고, 웹 대시보드에서 시각화하는 오디오 분석 엔진 및 대시보드입니다.

---

## 주요 기능

- **순수 Python DSP 분석 엔진 (`engine/`)**:
  - 전처리(리샘플 22050Hz, 모노, 피크 정규화, 무음 제거, 분석 구간 지정)
  - 특징 추출(`onset_detect` 128 hop, `chroma_cqt` + `onset_strength` 1024 hop, `beat_track` 마디 경계)
  - Cosine DTW 대략 정렬(`subseq=True` 카운트인 자동 탐색 지원) → ±70ms 탐욕 1:1 Onset 매칭 + LIS 단조성 보정
  - 4마디 창 선형회귀 템포 비율 `r` / `tempo_dev_pct`, 이동 중앙값 `trend`(`odd` 경계 반사) 및 `delta_ms`
  - 전체·구간별 MAE, RMSE, SD, Coverage 및 문제 구간 플래그(`timing`, `tempo`, `low_coverage`)
- **합성 정답 데이터 생성기 (`synth/`)**: 외부 WAV 없이 결정론적 타격음(타입 A), `time_stretch`(타입 B), 공통 교란 생성
- **FastAPI 백엔드 (`api/`)**: `GET /health`, `POST /analyze` (CORS, 임시파일 자동 정리, 400 검증)
- **웹 대시보드 (`web/`)**: Vite + React + TypeScript + Plotly.js (요약 카드, 템포 그래프, 타이밍 편차 산점도, 문제 구간 클릭 시 양 차트 동기 확대)

---

## 빠른 시작 (Quick Start)

### 1. 사전 요구사항
- [uv](https://docs.astral.sh/uv/) (Python 3.11+ 자동 관리)
- Node.js 20+ (`web/` 프론트엔드 실행용)

### 2. Python 환경 설치
```bash
uv sync
```

### 3. 데모용 합성 WAV 데이터셋 생성 (1초 소요)
오디오 바이너리는 저장소에 포함하지 않습니다. 아래 한 줄로 기준/합주 테스트 WAV 한 쌍(`data/synth/demo_ref.wav`, `demo_perf.wav`)을 즉시 생성할 수 있습니다.
```bash
uv run python -m synth.generate
```
*(실제 합주 녹음 파일은 팀 공유 드라이브 등에서 받아 `data/raw/`에 배치하세요.)*

### 4. 백엔드 & 프론트엔드 실행
```bash
# 터미널 1: FastAPI 서버 (http://localhost:8000)
uv run uvicorn api.main:app --reload --port 8000

# 터미널 2: React 대시보드 (http://localhost:5173)
cd web
npm install
npm run dev
```
브라우저에서 `http://localhost:5173`을 열고 `data/synth/demo_ref.wav`와 `data/synth/demo_perf.wav`를 업로드하면 템포/타이밍 플래그와 구간 확대를 바로 확인할 수 있습니다.

### 5. 단독 CLI & 자동 테스트
```bash
# 엔진 단독 CLI 실행
uv run python -m engine.pipeline data/synth/demo_ref.wav data/synth/demo_perf.wav

# 빠른 검증 (T1~T8 + 계약/회귀 테스트)
uv run pytest -m "not slow" -v

# 전체 검증 (T9 3분 WAV API 성능 테스트 포함)
uv run pytest -v

# 린트
uv run ruff check .
```

---

## 디렉터리 구조

```text
engine/       순수 Python DSP 분석 엔진 (config, schema, io, preprocess, features, align, match, timing, metrics, pipeline)
synth/        합성 정답 데이터 생성기 (samples, generate)
api/          FastAPI 서버 (/health, /analyze)
web/          Vite + React + TypeScript + Plotly.js 대시보드
tests/        pytest 자동 검증 스위트 (T1~T9)
experiments/  실험 스크립트 및 결과 아카이브
docs/         결정 로그(decisions.md) 및 샘플 응답 픽스처(fixtures/sample_analyze.json)
data/         로컬 오디오 데이터 (git 제외, split.json만 추적)
```

상세 구현 명세는 [SPEC.md](./SPEC.md)를 참고하세요.
