> **이 저장소는** 3인 팀 Band-Aid의 프로젝트(2026.12 ~ 진행 중, 2026 하반기 AI·SW창의융합 경진대회 출품)를 복사한 것입니다. 팀 원본은 AnHyunJun-michael/BandSync_AI(비공개)입니다.

## 내가 맡은 부분 (함하빈 · 결과 화면 UI/UX)

- **그래프 가로축 전환** : 템포·타이밍 그래프를 마디/시간 기준으로 전환 ([842d1a2](https://github.com/hamhabin/BandSync_AI/commit/842d1a2))
- **마디 묶어 보기** : 입력한 마디 수만큼 구간을 묶고, 입력값 검사와 저장 처리 ([cda8efa](https://github.com/hamhabin/BandSync_AI/commit/cda8efa))
- **문제 구간 표시 정리** : 분석할 수 없는 구간은 중립색으로 표시하고 문제 개수에서 제외, 편곡 차이·페이드아웃 안내 추가 ([c5b6518](https://github.com/hamhabin/BandSync_AI/commit/c5b6518))
- **결과 화면 재구성** : 결론 → 곡 지도 → 문제 카드 → 상세 순서로 변경 ([ac45cb0](https://github.com/hamhabin/BandSync_AI/commit/ac45cb0))

---

<div align="center">

<!-- Album Cover Style Header -->
<br />

# 🎸 BandSync AI

### *"느려진 걸까, 어긋난 걸까 — 합주실의 감(感)을 스튜디오의 숫자로 기록하다."*

기준 음원(Reference)과 밴드 합주 녹음(Performance)을 비교해  
**구간별 템포 흐름(Tempo Deviation, %)**과 **순수 타이밍 편차(δ, ms)**를  
수학적으로 분리해 시각화하는 오디오 분석 엔진 & 대시보드

<br />

![Python](https://img.shields.io/badge/Python-3.11+-18181B?style=for-the-badge&logo=python&logoColor=F59E0B)
![Audio DSP](https://img.shields.io/badge/Audio_DSP-librosa-E11D48?style=for-the-badge&labelColor=18181B)
![FastAPI](https://img.shields.io/badge/FastAPI-Backend-18181B?style=for-the-badge&logo=fastapi&logoColor=E11D48)
![React 19](https://img.shields.io/badge/React_19-TypeScript-18181B?style=for-the-badge&logo=react&logoColor=F59E0B)
![Plotly.js](https://img.shields.io/badge/Plotly.js-3.0-18181B?style=for-the-badge&logo=plotly&logoColor=E11D48)
![uv](https://img.shields.io/badge/Env-uv-F59E0B?style=for-the-badge&labelColor=18181B)

<br />

<!-- Demo / Screenshot Slot -->
<p align="center">
  <img src="docs/assets/demo.gif" alt="BandSync AI Dashboard Demo" width="880" />
</p>

</div>

---

## 💿 Liner Notes — About & Concept

> *"2절 후렴에서 좀 처진 것 같은데?"*  
> *"아니, 전체 템포가 살짝 느려진 거지 박자는 맞았어."*  
> 합주가 끝난 뒤 연습실 녹음 파일을 돌려 들을 때, 밴드라면 누구나 한 번쯤 겪는 대화입니다.

단순히 기준 음원과 합주 녹음의 시간 차이(`dt = t_perf - t_ref`)만 계산하면  
**곡 전체가 조금 느려진 현상(템포 드리프트)**과  
**특정 마디에서 박자가 흔들린 현상(타이밍 편차)**이 한데 뒤섞여 원인을 구분하기 어렵습니다.

**BandSync AI**는 스테레오 합주 녹음 **전체 믹스**를 기준 음원과 정밀 정렬한 뒤,  
두 요소를 수학적으로 분리해 객관적인 참고 지표를 제공합니다.

- **대상 사용자**  
  합주 녹음을 객관적으로 점검하고 싶은 **인디·아마추어 밴드 합주 팀, 밴드 마스터, 세션 연주자**
- **해석 원칙**  
  연주 실력을 점수화하거나 특정 악기의 잘못을 단정하지 않고,  
  **기준 음원 대비 밴드 전체의 참고 지표**를 투명하게 제공합니다.

### 🎛️ Signal Flow & Architecture

```mermaid
flowchart TD
    subgraph Input["Audio Input (WAV / MP3)"]
        direction LR
        R["Reference Track"]
        P["Band Mix Recording"]
    end

    subgraph Engine["Pure Python DSP Engine (engine/)"]
        direction TB
        PRE["1. Preprocess — 22050Hz, Mono, Peak Norm, Trim / Range"]
        FEAT["2. Features — Onset (128 hop), Chroma + Strength (1024 hop), Beats"]
        DTW["3. Coarse Align — 13xT Cosine DTW / Subseq Count-in"]
        MATCH["4. Precision Match — ±70ms Greedy 1:1 + LIS Monotonic"]
        SEP["5. Separation — 4-Bar OLS Tempo r + Odd Median Trend -> delta (ms)"]
        MET["6. Metrics & Flags — MAE, RMSE, SD, Coverage & Section Flags"]
        PRE --> FEAT --> DTW --> MATCH --> SEP --> MET
    end

    subgraph Serving["API & Studio Dashboard"]
        direction LR
        API["FastAPI (/health, /bars/preview, /analyze, /feedback)"]
        WEB["React 19 + TypeScript + Plotly.js Dashboard"]
        LLM["Ollama / OpenAI AI Coach"]
        API -->|"Validated JSON (AnalyzeResult)"| WEB
        API <-->|"Metrics-Only Prompt"| LLM
    end

    R --> PRE
    P --> PRE
    MET --> API
```

---

## 🎸 Setlist — Key Features

### 1. 템포 흐름과 타이밍 편차의 완전한 분리
- **템포 변화율**: 4마디 슬라이딩 창 선형회귀(`t_perf = a + r · t_ref`)로  
  구간별 **Tempo Deviation** `(1/r - 1) × 100 (%)`을 계산합니다.
- **순수 타이밍 편차**: 원시 시차 `dt(i)`에서 이동 중앙값 추세 `trend(i)`(`odd` 경계 반사 적용)를 제거해  
  순수 편차 `δ(i) = dt(i) - trend(i) (ms)`만 뽑아냅니다.

### 2. 2단계 정렬: DTW 대략 정렬 → ±70ms 정밀 1:1 Onset 매칭
- **대략 정렬**: `dtw_hop=1024`(≈46ms) 기반 `(13, T)` Chroma + Onset Strength 행렬로  
  Cosine DTW를 수행합니다. (`use_subseq=true`로 스틱 카운트인·앞 무음 구간 자동 탐색 지원)
- **정밀 매칭**: `onset_hop=128`(≈5.8ms) 고해상도 Onset을 거리 오름차순 탐욕 1:1 매칭한 뒤,  
  최장 증가 부분수열(LIS)로 시간 단조성을 보장합니다.

### 3. 문제 구간 자동 마킹 & 신뢰도 경고
- 전체 및 구간별 **MAE, RMSE, SD, Alignment Coverage**를 산출하고 기준 초과 구간에 플래그를 부여합니다.
- `timing` (`MAE > 50ms`) · `tempo` (`|Tempo Deviation| > 5%`) · `low_coverage` (`Coverage < 0.6`, 신뢰도 낮음 표시) · `no_onsets` (박자 없음, 측정 불가) · `arrangement_diff` (편곡 차이·제외 구간)

### 4. 스튜디오 콘솔 스타일 웹 대시보드 (`web/`)
- **스튜디오 UI**: 1줄 탑바, 접이식 업로드 드로어, 2+3 에디토리얼 진단 카드(다크 핵심 카드 `Tempo Dev`·`MAE` + 보조 카드 `RMSE`·`SD`·`Coverage`),  
  로컬 분석 히스토리 드로어, 인터랙티브 Stageshow 인트로·10초 시각 가이드를 제공합니다.
- **동기 확대(Sync-Zoom)**: 문제 구간 목록이나 연습 가이드 카드를 클릭하면  
  **템포 그래프와 타이밍 편차 그래프가 해당 마디 범위로 동시에 확대**됩니다.

### 5. 실전 합주 코칭 워크플로 (`P1-1 ~ P1-3`)
- **P1-1 AI 합주 코칭 (`POST /feedback`)**  
  분석 결과 JSON 수치만 근거로 로컬 Ollama(`exaone3.5:2.4b` 기본) 또는 OpenAI 호환 API를 통해  
  밴드원 눈높이의 한국어 피드백을 생성하며, `low_coverage` 구간은 신뢰도 낮음으로 자동 분리 안내합니다.
- **P1-2 반복 테이크 비교 (`TakeComparisonPanel`)**  
  동일 기준곡에 대한 여러 합주 테이크의 템포 편차·MAE·Coverage 추이를 나란히 비교합니다.
- **P1-3 구간별 연습 방향 추천 (`PracticeGuidePanel`)**  
  구간 플래그 유형(템포·타이밍·복합·저신뢰)에 맞춰 권장 메트로놈 BPM과 단계별 합주 연습법을 제안합니다.

### 6. 합성 검증 & 실음원 실험 스위트 (`synth/`, `experiments/`, `tests/`)
- `numpy` 기반 프로시저럴 타격음(타입 A), `time_stretch`(타입 B), 공통 교란(-12dB, SNR 30dB, 앞 무음, 4박 카운트인)을 자체 생성해  
  `SPEC.md` 11장 **T1~T9 검증 게이트 및 API·실험 회귀 테스트(51개)**를 자동 검증합니다.
- `experiments/`에 합성 벤치마크(Exp 3·5) 결과 CSV/PNG·스코어카드와 실음원용 Exp 1·2·4 스크립트를 완비했습니다.

<details>
<summary>🎚️ <b>DSP 핵심 파라미터 & 검증 실측 결과 펼쳐보기 (T1~T9 & Exp 3·5)</b></summary>

<br />

| 항목 | 설정 / 실측치 | 비고 |
| :--- | :--- | :--- |
| **샘플레이트 / Hop** | `sr=22050`<br />`onset_hop=128` (≈5.8ms)<br />`dtw_hop=1024` (≈46ms) | 고해상도 정밀도와<br />DTW 메모리 예산 균형 |
| **매칭 반경 / 창 크기** | `match_window_ms=70`<br />`tempo_win_bars=4`<br />`trend_win_bars=4` | 4/4 박자 기준<br />API 요청 시 일부 오버라이드 가능 |
| **경계 패딩**<br />(`trend_pad_mode`) | `"odd"` 기본값<br />(`"reflect"` 비교 옵션 유지) | T5(`r=1.05`) 경계 2마디 MAE:<br />`odd=5.35ms` vs `reflect=30.75ms` |
| **자동 검증 (`pytest`)** | **전체 51/51 PASS**<br />(`50 fast + 1 slow T9`) | T1~T9, `#2·#3·#4` 회귀, `/feedback` 보안·프롬프트,<br />실음원 실험 스크립트 회귀 포함 |
| **합성 벤치마크**<br />(Exp 3 & 5) | **전 게이트 PASS**<br />([synthetic_scorecard.md](./experiments/results/synthetic_scorecard.md)) | T4 타격 편차 오차 `0.63ms`<br />복합 스트레스 `MAE=2.63ms` |
| **3분 WAV 응답 (T9)** | **`7.37초`**<br />(`tempo_dev=-4.76%`, `MAE=6.67ms`, `cov=1.000`) | 30초 목표 대비 약 4배 여유<br />(`lifespan` 워밍업 적용) |

</details>

---

## 🎚️ Gear & Instruments — Tech Stack

| Layer | Gear / Library | 선정 이유 |
| :--- | :--- | :--- |
| **Audio DSP Engine** | `Python 3.11+`, `librosa`<br />`NumPy`, `SciPy`, `Pandas`, `SoundFile` | CQT Chroma, 고해상도 Onset 검출, Cosine/Subseq DTW,<br />수치 선형회귀를 순수 Python 모듈로 완전 격리 구현 |
| **Schema & Config** | `Pydantic v2` | 단일 파라미터 소스(`AnalysisConfig`, 비유한값·범위 즉시 검증) 및<br />엔진·API·프론트 공통 JSON 계약(`AnalyzeResult`) 보장 |
| **Backend API & LLM** | `FastAPI`, `Uvicorn`<br />`python-multipart`, `httpx` | 동기 스레드풀 기반 CPU-bound 오디오 분석(`/analyze`),<br />`TemporaryDirectory` 자동 정리, 로컬 Ollama / OpenAI 호환 코칭(`/feedback`) |
| **Frontend Dashboard** | `React 19`, `TypeScript 5.7`, `Vite 6.2`<br />`Plotly.js 3.0`, `lucide-react` | `ms`/`%` 정밀 2D 그래프 동기 확대(Zoom), Stageshow 프리뷰,<br />반복 테이크 비교·연습 가이드·AI 코칭 UI |
| **Tooling & QA** | `uv`, `pytest`, `httpx`<br />`Ruff`, `Matplotlib` | 크로스플랫폼 락파일(`uv.lock`) 기반 초고속 환경 재현,<br />T1~T9 수치 회귀 테스트 및 코드 스타일 통일 |

---

## 🥁 Soundcheck — Getting Started

### Prerequisites
- **[uv](https://docs.astral.sh/uv/)** — Python 3.11+ 자동 다운로드 및 `.venv` 관리
- **Node.js 20+** — `web/` 대시보드 실행용
- **ffmpeg** *(선택)* — `.mp3` 등 비-WAV 포맷 디코딩 시 권장 (`WAV`만 쓰면 생략 가능)

<details>
<summary>💻 <b>OS별 설치 및 환경 주의사항 펼쳐보기 (Windows / macOS / Linux)</b></summary>

#### 🪟 Windows 11 (x64 · PowerShell)
```powershell
# uv & Node.js 20+ 설치 (설치 후 새 PowerShell 창을 열어 PATH를 반영하세요)
winget install astral-sh.uv
winget install OpenJS.NodeJS.LTS
# (선택) MP3 지원용 ffmpeg
winget install Gyan.FFmpeg
```
- `win_amd64` 환경은 `uv.lock` 프리빌드 휠로 바로 설치됩니다. *(기본 Python 3.11 기준 Windows ARM64는 `llvmlite`/`numba` 프리빌드 휠 미지원)*
- **스마트 앱 컨트롤 주의** ([#1](https://github.com/AnHyunJun-michael/BandSync_AI/issues/1)): `os error 4551` 또는 `soxr_ext` 차단 발생 시 아래 **3번**의 Windows 트러블슈팅을 참고하세요.

#### 🍎 macOS (Apple Silicon 공식 지원 · Intel Mac은 Docker `linux/amd64` 또는 별도 LLVM 빌드 필요)
```bash
# Homebrew로 uv, Node.js, 오디오 라이브러리 설치
brew install uv node libsndfile ffmpeg
```
- Apple Silicon(`arm64`)은 `uv.lock` 프리빌드 휠이 완비되어 `uv sync` 후 `uv run uvicorn api.main:app --reload --port 8000`으로 바로 실행됩니다.
- **Intel Mac(`x86_64`) 주의**: `llvmlite 0.50.0`·`numba 0.68.1` 프리빌드 휠이 없어 `uv sync` 시 소스 빌드(LLVM/CMake 필요)가 실패할 수 있습니다. `Docker (linux/amd64)`(`uv.lock`에 `manylinux_x86_64` 휠 완비) 또는 별도 LLVM/CMake 소스 빌드가 필요합니다.
- 만약 `.venv` 내 네이티브 모듈(`.so`/`.dylib`)에서 Gatekeeper 경고가 뜨면 `xattr -dr com.apple.quarantine .venv` 실행 후 재시도하세요.

#### 🐧 Linux (Ubuntu / Debian · WSL2)
```bash
# 시스템 오디오 라이브러리 (soundfile/librosa 실행에 필수)
sudo apt update && sudo apt install -y libsndfile1 ffmpeg curl

# uv 설치 및 현재 셸 PATH 반영
curl -LsSf https://astral.sh/uv/install.sh | sh
. "$HOME/.local/bin/env"

# Node.js 20+ (apt 기본 패키지는 구버전일 수 있으므로 nvm 또는 NodeSource 권장)
curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
export NVM_DIR="$HOME/.nvm"
. "$NVM_DIR/nvm.sh"
nvm install 20
```
- 최소 Linux/WSL 환경에서 `libsndfile1`이 없으면 `OSError: sndfile library not found` 에러가 발생하므로 반드시 먼저 설치하세요.

</details>

### 1. 클론 및 Python 환경 동기화
```bash
git clone https://github.com/AnHyunJun-michael/BandSync_AI.git
cd BandSync_AI
uv sync
```

### 2. 데모용 합성 WAV 생성 (1초 소요)
> 오디오 바이너리(`*.wav`, `*.mp3`)는 저장소 경량화를 위해 Git에 포함하지 않습니다.  
> 아래 한 줄로 템포 저하(9–16마디)와 타이밍 이탈(4–6마디 ±55–60ms)이 포함된  
> 데모 WAV 한 쌍을 즉시 생성할 수 있습니다.

```bash
uv run python -m synth.generate
# 생성 결과:
#   data/synth/demo_ref.wav
#   data/synth/demo_perf.wav
#   data/synth/demo_truth.json
```
*(실제 합주 녹음 파일 또는 오픈소스 음원은 `data/raw/`에 배치하세요 — 오디오 바이너리는 `.gitignore`로 자동 제외됩니다.)*

> **시연 음원 고지**: 시연 음원은 오픈소스 멀티트랙 데이터셋(**BabySlakh**, Manilow et al., 2019, **CC BY 4.0**)의 전체 믹스 음원(`mix.wav`)에 템포 변동·카운트인 등 합주 환경 변형을 적용한 시뮬레이션 합주 데이터(`uv run python -m synth.build_demo_takes`)이며, 실제 합주 녹음과 동일하게 **단일 믹스 WAV만 입력**하여 분석합니다.

### 3. 백엔드 & 대시보드 실행
```bash
# Terminal 1 — FastAPI Backend (http://localhost:8000)
uv run uvicorn api.main:app --reload --port 8000
```
`INFO: Application startup complete.`가 출력되면 준비 완료입니다. 이후 커서만 깜빡이는 것은 요청 대기 상태이니 터미널을 그대로 두세요.  
(시작 시 엔진 워밍업 중 출력되는 `UserWarning: n_fft=1024 is too large ...` 경고는 무시해도 됩니다.)

> 🪟 **Windows — 스마트 앱 컨트롤 차단 해결 (`os error 4551` / `soxr_ext`)**  
> - **`Failed to spawn: uvicorn / pytest / ruff` (`os error 4551`)**: `.venv\Scripts\*.exe`가 차단된 경우입니다. **python 모듈 방식**으로 실행하세요.
>   ```powershell
>   uv run python -m uvicorn api.main:app --reload --port 8000
>   # 동일하게 테스트/린트도: uv run python -m pytest -v / uv run python -m ruff check .
>   ```
> - **`Engine warmup failed: ... DLL load failed while importing soxr_ext`**: `librosa` 의존 모듈 `soxr_ext.pyd`가 차단된 경우로, 이 상태에서는 분석도 실패합니다.  
>   **Windows 보안 → 앱 및 브라우저 컨트롤 → 스마트 앱 컨트롤 설정 → 끄기** 후 서버를 다시 실행하세요.  
>   (최신 Windows 11(2026년 4월 업데이트 KB5083769 이후)에서는 같은 메뉴에서 다시 켤 수 있습니다.  
>   이전 버전이거나 선택적 진단 데이터가 꺼져 있으면 다시 켤 때 Windows 초기화가 필요할 수 있습니다.  
>   Defender 백신·방화벽 등 다른 보안 기능은 유지됩니다.)

```bash
# Terminal 2 — React Dashboard (http://localhost:5173)
cd web
npm install
npm run dev
```
브라우저에서 `http://localhost:5173`을 열고 `data/synth/demo_ref.wav`와 `data/synth/demo_perf.wav`를 업로드하면  
템포·타이밍 플래그와 구간 동기 확대를 바로 확인할 수 있습니다.  
*(참고: 다른 프로세스가 5173을 사용 중이면 Vite가 `5174`로 열려 백엔드 CORS에 차단되므로 반드시 **5173 포트**에서 접속하세요.)*

### 4. (선택) 로컬 Ollama AI 코칭 연결
- **핵심 분석 기능**(업로드·템포/타이밍 그래프·문제 구간 확대·멀티테이크 비교)은 위 **2개 서버(`uvicorn` + `vite`)만으로 동작**합니다.
- **P1-1 AI 합주 피드백 버튼**까지 사용하려면 아래 중 하나를 함께 실행·설정하세요:
```bash
# 방법 A: 로컬 Ollama 설치 후 모델 다운로드 및 실행 (기본값: exaone3.5:2.4b)
#   Windows: Ollama 앱(https://ollama.com/download) 실행 시 백그라운드 상주
#   macOS:   brew install --cask ollama
#   Linux:   curl -fsSL https://ollama.com/install.sh | sh
ollama pull exaone3.5:2.4b
ollama serve

# 방법 B: Ollama 없이 외부 API 사용 시 .env.example을 .env로 복사해 키 설정 (Groq / OpenAI 등)
```

### 5. 단독 CLI · 실험 · 테스트 검증
```bash
# 분석 엔진 단독 CLI 실행 (서버 없이 JSON 출력)
uv run python -m engine.pipeline data/synth/demo_ref.wav data/synth/demo_perf.wav

# 합성 벤치마크 실험 실행 (Exp 3 & Exp 5 CSV/PNG 생성)
uv run python -m experiments.run_synthetic

# 빠른 테스트 (T1~T8 + /feedback + 실험 스크립트 회귀)
uv run pytest -m "not slow" -v

# 전체 테스트 (T9 3분 WAV 30초 성능 테스트 포함)
uv run pytest -v

# 린트 & 프론트 타입체크·빌드 (Windows PowerShell 5.1 / macOS / Linux 공통)
uv run ruff check .
npm --prefix web run build
```

<details>
<summary>📡 <b>API 엔드포인트 요약 펼쳐보기 (<code>api/main.py</code>, <code>api/feedback.py</code>)</b></summary>

<br />

| Method | Endpoint | 설명 |
| :---: | :--- | :--- |
| `GET` | `/health` | 서버 상태 확인 → `{"ok": true}` |
| `POST` | `/bars/preview` | **입력**: `multipart/form-data` — `reference`, 선택(`beats_per_bar`, `bpm_override`, `bar1_start_sec`)<br />**출력**: `BarsPreviewResponse` (원곡 기준 마디 경계 `bars[]`, `bpm_ref`, `offset_sec`) |
| `POST` | `/analyze` | **입력**: `multipart/form-data` — `reference`, `performance`, 선택(`ref_start`/`ref_end`, `ref_bar_start`/`ref_bar_end`, `perf_start`/`perf_end`, `use_subseq`, `beats_per_bar`, `bpm_override`, `bar1_start_sec`, `exclude_ref_ranges`, `auto_exclude_arrangement`, 파라미터 오버라이드)<br />**출력**: `AnalyzeResult` JSON 반환 (검증·디코딩 오류 시 `HTTP 400`) |
| `POST` | `/feedback` | **입력**: `AnalyzeResult` JSON<br />**출력**: 로컬 Ollama(`exaone3.5:2.4b` 기본) 또는 OpenAI 호환 API 기반 한국어 코칭 리포트<br />(`low_coverage` 구간 분리, `no_onsets`·`arrangement_diff` 단독 구간 제외) |

</details>

---

## 🎹 Backstage — Project Structure

```text
BandSync_AI/
├── engine/                       # 순수 Python DSP 분석 엔진 (API/UI 완전 격리)
│   ├── config.py                 # AnalysisConfig 단일 파라미터 소스 (SPEC §4)
│   ├── schema.py                 # AnalyzeResult Pydantic 출력 계약 (SPEC §6)
│   ├── io.py                     # 오디오 로드 및 빈/무음/손상 검증
│   ├── preprocess.py             # 리샘플, 모노, 피크 정규화, trim, 분석 구간 절단
│   ├── features.py               # onset_detect, onset_strength, chroma_cqt, beat_track, 마디 경계
│   ├── align.py                  # (13, T) 특징 행렬, 양방향 Subseq DTW, step 비용, 단조 보간
│   ├── arrangement.py            # 페이드아웃 감지, 편곡 차이(ref_only/perf_only/mismatch) 탐지·제외
│   ├── match.py                  # ±70ms 탐욕 1:1 Onset 매칭 + O(N log N) LIS 단조성 필터
│   ├── timing.py                 # 4마디 창 OLS 템포 비율 r, trend(odd/reflect), delta(ms)
│   ├── metrics.py                # summary/sections MAE·RMSE·SD·Coverage 및 문제 구간 플래깅
│   └── pipeline.py               # analyze() 엔트리포인트 및 단독 CLI
├── synth/                        # 외부 WAV 없는 결정론적 합성 데이터 생성기
│   ├── samples.py                # 프로시저럴 킥·스네어·하이햇·코드·카운트인 합성
│   ├── generate.py               # 타입 A·B, 공통 교란, truth.json 생성 및 CLI
│   └── build_demo_takes.py       # 오픈소스 단일 믹스 기반 3테이크 시연 음원 생성기 (22050Hz·subseq 가드)
├── api/                          # FastAPI 백엔드 서버
│   ├── main.py                   # /health, /bars/preview, /analyze, /feedback, CORS, lifespan 워밍업, 임시파일 정리
│   └── feedback.py               # P1-1 LLM 코칭 프롬프트 빌더 및 Ollama/OpenAI 호환 클라이언트
├── web/                          # Vite + React 19 + TypeScript + Plotly.js 대시보드
│   └── src/
│       ├── components/           # UploadPanel, SummaryCards, TempoChart, TimingChart, SectionList,
│       │                         # FeedbackPanel, TakeComparisonPanel, PracticeGuidePanel, HistoryDrawer 등
│       ├── stageshow/            # 인터랙티브 인트로·벤토·10초 가이드 프리뷰 컴포넌트
│       ├── lib/                  # api.ts, analysis.ts, history.ts, practice.ts
│       └── types/                # analyze.ts (engine/schema.py 1:1 매핑)
├── tests/                        # pytest 자동 검증 스위트 (T1~T9 + /feedback + 실험·엣지케이스)
├── experiments/                  # SPEC §12 실험 스크립트 (Exp 1~5, annotations.py) 및 results/ 아카이브
├── docs/
│   ├── assets/                   # README 실 대시보드 데모 GIF (demo.gif)
│   ├── decisions.md              # SPEC 14장 미정 사항 실험 근거 및 확정 로그
│   └── fixtures/
│       └── sample_analyze.json   # 대시보드 데모·계약 검증용 샘플 JSON
├── data/                         # 로컬 오디오 저장 경로 (git 제외, split.json만 추적)
├── CHANGELOG.md                  # 버전·이슈별 변경 이력 (Keep a Changelog)
├── SPEC.md                       # 단일 구현 명세서
├── pyproject.toml                # Python 3.11+ 의존성, pytest, ruff 설정
└── uv.lock                       # 크로스플랫폼 의존성 락파일
```

---

## 🎤 License & Credits

### License
- Private 저장소 — 추후 Public 전환 시 라이선스 확정 예정

### Band & Credits
- **Team BandSync AI**: 3인 개발 팀 (Core/DSP · Web Dashboard · Experiments/QA)
- **Specification & Decision Log**: 구현 상세는 [SPEC.md](./SPEC.md), [docs/decisions.md](./docs/decisions.md), [CHANGELOG.md](./CHANGELOG.md)를 참고하세요.
- **Contributing**: GitHub Issues를 통해 버그 리포트 및 기능 제안을 등록하고, PR 생성 전 `pytest`·`ruff`·`npm --prefix web run build` 통과를 확인해 주세요.
