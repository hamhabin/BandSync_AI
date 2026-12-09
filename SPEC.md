# BandSync AI — 개발 명세 (SPEC)

> 이 문서는 구현용 명세다. 기획서(대회 제출용)의 배경·차별성·기대효과는 제외했다.
> 에이전트는 이 문서를 기준으로 구현하고, 문서에 없는 결정은 임의로 정하지 말고 **14. 미정 사항**에 추가한 뒤 사람에게 확인한다.

---

## 1. 한 줄 정의

기준 음원(reference)과 밴드 합주 녹음(performance)을 입력받아 **구간별 템포 차이**와 **템포 흐름을 제거한 타이밍 편차**를 따로 계산하고, 웹 대시보드에 그래프로 보여준다.

- 측정 대상: 스테레오 합주 녹음 **전체 믹스** vs 기준 음원 (밴드 전체의 기준 대비 타이밍)
- 측정하지 않는 것: 악기 간 상호 동기화 (P2)

---

## 2. 범위

### P0 (필수)
1. 기준 음원 / 합주 음원 업로드 (WAV, MP3)
2. 전처리: 리샘플, 모노, 음량 정규화, 앞뒤 무음 제거, **분석 구간 지정**
3. 특징 추출: BPM, Beat, Onset, Chroma, Onset strength
4. DTW 대략 정렬 → Onset 정밀 매칭(±70ms, 1:1)
5. 템포 비율 r, Tempo Deviation, 타이밍 편차 δ 계산
6. 지표: MAE, RMSE, SD(δ 기준), Alignment Coverage
7. 대시보드: 요약 수치, 템포 그래프, 타이밍 편차 그래프, 문제 구간 목록
8. 합성 데이터 생성기 + 자동 검증 테스트

### P1 (순서대로, 일정 여유 시)
1. LLM 기반 구간별 결과 설명·피드백
2. 반복 테이크 비교 화면
3. 구간별 연습 방향 추천

### 하지 않음 (Non-goals)
- 악기별 음원 분리(Demucs), 악기 간 동기화
- 실시간 분석, 모바일 앱, 영상·제스처 분석
- 편곡 차이 자동 보정(악보 기반 마디 보정) → 확장 아이디어. 지금은 **분석 구간 지정**으로만 대응
- 딥러닝 모델 학습
- 사용자 계정, DB, 배포 서버 (시연은 로컬 실행 + 화면 녹화)

---

## 3. 구조

```
분석 엔진 (Python 모듈)  →  FastAPI (/analyze, JSON)  →  React (Vite) + Plotly
```

- 분석 엔진은 화면·서버 코드를 import하지 않는다. CLI/테스트에서 단독 실행 가능해야 한다.
- 모든 파라미터는 `engine/config.py` 한 곳에 두고, API 요청으로 일부 덮어쓸 수 있게 한다.
- **대체안:** 웹 연동이 일정 기준(13장)까지 안 되면 같은 엔진을 Streamlit 단일 화면으로 붙인다.

### 권장 디렉터리 (CLI가 확정)

```
engine/      io, preprocess, features, align, match, timing, metrics, pipeline, config
synth/       합성 데이터 생성기
api/         FastAPI 앱
web/         Vite + React + Plotly
tests/       pytest (합성 데이터 기반 수치 검증)
experiments/ 실험 스크립트와 결과(CSV/PNG)
data/        raw/, synth/, annotations/  (git 제외)
```

### 기술 스택
Python 3.11+, librosa, numpy, scipy, pandas, soundfile, FastAPI, uvicorn, pytest / React(Vite), Plotly.js

---

## 4. 파라미터 기본값 (`engine/config.py`)

| 이름 | 기본값 | 설명 |
|---|---|---|
| `sr` | 22050 | 분석 샘플레이트 |
| `onset_hop` | 128 | Onset 검출 hop (≈5.8ms). 정밀 매칭 해상도를 위해 DTW와 분리 |
| `dtw_hop` | 1024 | DTW 특징 hop (≈46ms). 메모리 사용 제한 목적 (14장 참고) |
| `trim_top_db` | 40 | 앞뒤 무음 제거 기준(dB) |
| `onset_w` | 1.0 | DTW 특징에서 onset strength 가중치 |
| `match_window_ms` | 70 | 정밀 매칭 탐색 반경 |
| `beats_per_bar` | 4 | 마디당 박 수 (4/4 가정) |
| `tempo_win_bars` | 4 | r 계산 창 길이(마디). 허용 범위 2~4 |
| `tempo_hop_bars` | 1 | r 계산 창 이동 간격 |
| `trend_win_bars` | 4 | trend 이동 중앙값 창(앞뒤 각 2마디) |
| `trend_pad_mode` | `"odd"` | 경계 패딩 (T5 실측 근거로 확정: `odd` 5.35ms vs `reflect` 30.75ms). 대안 `"reflect"` (14장) |
| `sd_ddof` | 0 | SD 분모(N). 대안 1 (14장) |
| `flag_delta_ms` | 50 | 문제 구간 표시: 구간 MAE(δ) 기준 (잠정) |
| `flag_tempo_pct` | 5 | 문제 구간 표시: \|Tempo Deviation\| 기준 (잠정) |
| `min_coverage` | 0.6 | 이 값 미만이면 `low_coverage` 경고 (잠정) |

---

## 5. 처리 단계

### 5.1 입력·전처리 — `preprocess.py`
1. 로드: `librosa.load(path, sr=sr, mono=True)`
2. 음량 정규화: 피크 정규화(`librosa.util.normalize`)
3. 앞뒤 무음 제거: `librosa.effects.trim(top_db=trim_top_db)`. 제거한 앞부분 길이를 `offset_sec`로 기록
4. 분석 구간 지정(선택): `ref_start/ref_end`, `perf_start/perf_end` (초). 지정 시 해당 구간만 사용
5. 카운트인(스틱·육성) 처리: 아래 둘 중 하나
   - `perf_start`를 사용자가 지정
   - `use_subseq=true`면 Subsequence DTW(5.3)로 합주 음원 안에서 기준 구간의 시작점을 자동 탐색

모든 시각은 **각 파일의 분석 구간 시작을 0초**로 하는 값으로 다룬다. 출력에는 원본 파일 기준 시각도 함께 넣는다.

### 5.2 특징 추출 — `features.py`
- Onset: `librosa.onset.onset_detect(y, sr, hop_length=onset_hop, units="time")`
- Onset strength: `librosa.onset.onset_strength(hop_length=dtw_hop)`
- Chroma: `librosa.feature.chroma_cqt(hop_length=dtw_hop)`
- Beat / BPM: `librosa.beat.beat_track` (기준 음원에서 마디 경계 생성에 사용, 5.5)

### 5.3 DTW 대략 정렬 — `align.py`
- 특징 행렬: `[chroma(12, 프레임별 L2 정규화); onset_w * onset_strength(1, 0~1 정규화)]` → shape (13, T)
- `librosa.sequence.dtw(X=ref_feat, Y=perf_feat, metric="cosine", subseq=use_subseq)`
- 반환 경로는 끝→시작 순서이므로 뒤집는다. 경로 점을 초 단위 `(t_ref, t_perf)` 배열로 변환해 저장
- 함수 `map_ref_to_perf(t_ref) -> t_perf`: 경로를 단조 보간하여 기준 시각을 합주 시각으로 옮긴다 (같은 t_ref에 여러 점이면 평균)

### 5.4 Onset 정밀 매칭 — `match.py`
1. 기준 Onset 각각에 대해 `t_hat = map_ref_to_perf(t_ref)`
2. 합주 Onset 중 `|t_perf − t_hat| ≤ match_window_ms` 인 후보 쌍을 모두 만든다
3. 후보 쌍을 거리 오름차순으로 정렬하고, 기준·합주 Onset 모두 **한 번씩만** 쓰이도록 탐욕적으로 배정
4. 배정된 쌍을 t_ref 순으로 정렬한 뒤, t_perf가 단조 증가하지 않는 쌍을 제거 (t_perf 기준 최장 증가 부분수열만 유지)
5. 매칭되지 않은 기준 Onset은 `unmatched_ref`로 기록하고 편차 계산에서 제외
6. `coverage = 매칭 수 / 분석 구간 내 기준 Onset 수`

### 5.5 마디 경계
- 기준 음원 beat_track 결과에서 `beats_per_bar`개 박마다 마디 경계를 둔다 (첫 박 = 1마디 시작으로 가정)
- 마디 경계는 기준 음원 시간축 기준. 각 이벤트에 `bar` 번호를 붙인다

### 5.6 템포 비율 r과 Tempo Deviation — `timing.py`
- 기준 시간축에서 `tempo_win_bars` 마디 창을 `tempo_hop_bars` 마디씩 이동
- 창 안의 DTW 경로 점 `(t_ref, t_perf)`에 선형회귀 `t_perf = a + r · t_ref` → 기울기 r
- `tempo_dev_pct = (1/r − 1) × 100`  (+ = 기준보다 빠름, − = 기준보다 느림)
- 경로 점이 너무 적은 창(예: 10개 미만)은 `null`

### 5.7 원시 차이, trend, 타이밍 편차 — `timing.py`
- `dt(i) = t_perf(i) − t_ref(i)`  (매칭된 쌍만)
- `trend(i)`: t_ref(i) 기준 앞뒤 `trend_win_bars/2` 마디 안에 있는 dt 값들의 **중앙값**
- 경계 처리: 곡 처음·끝 `trend_win_bars/2` 마디 안의 이벤트를 경계 시각 기준으로 거울 반사하여 덧붙인 뒤 중앙값 계산
  - `reflect`: 반사된 점의 값 = 원래 dt
  - `odd`: 반사된 점의 값 = 2·dt(경계) − dt (선형 추세 보존)
- `delta(i) = dt(i) − trend(i)`  (+ = 그 구간 흐름보다 늦음, − = 빠름)

### 5.8 지표 — `metrics.py`
δ(ms) 목록에 대해 계산한다. 곡 전체(`summary`)와 구간별(`sections`, 템포 창과 같은 단위) 모두 낸다.
- `mae_ms = mean(|δ|)`
- `rmse_ms = sqrt(mean(δ²))`
- `sd_ms = std(δ, ddof=sd_ddof)`
- `coverage`
- `tempo_dev_pct`: summary는 전체 경로 회귀 r로, sections는 해당 창 값

### 5.9 문제 구간 표시
- 구간 `mae_ms > flag_delta_ms` → `"timing"` 플래그
- 구간 `|tempo_dev_pct| > flag_tempo_pct` → `"tempo"` 플래그
- 구간 `coverage < min_coverage` → `"low_coverage"` 플래그 (이 구간 수치는 신뢰 낮음으로 표시)
- 구간 내 기준 Onset이 0개(`n_ref == 0`) → `"no_onsets"` 플래그 (`"low_coverage"` 대신 부여, 무음·쉼표·브레이크 구간으로 측정 불가)
- 편곡 차이(`ref_only`/`perf_only`/`mismatch`) 또는 다중 제외 구간과 겹침 → `"arrangement_diff"` 플래그 (템포·타이밍·매칭률 평가에서 제외)

---

## 6. 출력 JSON (`/analyze` 응답, 엔진 `pipeline.analyze()` 반환값 동일)

단위: 시각은 초(sec), 편차는 밀리초(ms), 템포는 %.

```json
{
  "meta": {
    "version": "0.1.0",
    "params": { "sr": 22050, "onset_hop": 128, "dtw_hop": 1024, "match_window_ms": 70 },
    "ref":  { "filename": "ref.wav",  "duration_sec": 180.2, "offset_sec": 0.42, "range": [0, 180.2] },
    "perf": { "filename": "take1.wav", "duration_sec": 189.7, "offset_sec": 2.10, "range": [0, 189.7] },
    "bpm_ref": 120.0
  },
  "summary": {
    "mae_ms": 18.4, "rmse_ms": 27.9, "sd_ms": 24.1,
    "coverage": 0.87, "tempo_dev_pct": -4.8,
    "n_ref_onsets": 812, "n_matched": 706
  },
  "bars": [ { "bar": 1, "ref_start": 0.50, "ref_end": 2.50 } ],
  "tempo": [
    { "bar_start": 1, "bar_end": 4, "ref_center_sec": 4.5, "r": 1.05, "tempo_dev_pct": -4.76 }
  ],
  "events": [
    { "i": 0, "bar": 1, "t_ref": 0.512, "t_perf": 0.538,
      "dt_ms": 26.0, "trend_ms": 24.0, "delta_ms": 2.0 }
  ],
  "unmatched_ref": [ 3.104, 7.880 ],
  "sections": [
    { "bar_start": 1, "bar_end": 4, "mae_ms": 12.1, "rmse_ms": 15.0, "sd_ms": 14.2,
      "coverage": 0.91, "tempo_dev_pct": -4.76, "flags": [] }
  ],
  "warnings": [ "low_coverage" ]
}
```

- 스키마는 `engine/schema.py`(pydantic)로 정의하고 API 응답과 테스트에서 같이 쓴다.

---

## 7. API — `api/main.py`

| 메서드 | 경로 | 내용 |
|---|---|---|
| GET | `/health` | `{"ok": true}` |
| POST | `/analyze` | multipart: `reference`(file), `performance`(file), 선택 필드 `ref_start, ref_end, perf_start, perf_end, use_subseq` → 6장 JSON |
| POST | `/feedback` (P1-1) | 6장 JSON을 받아 LLM 피드백 텍스트 반환 |

- CORS: Vite 개발 서버(`http://localhost:5173`) 허용
- 업로드 파일은 임시 폴더에 저장 후 분석, 응답 후 삭제
- 오류: 디코딩 실패·빈 오디오 → 400과 사유 메시지

---

## 8. 화면 — `web/`

한 페이지 구성. 대상은 통계 용어를 모르는 일반 밴드부원이며, 결과 화면은 결론부터 보여 주고 상세 수치는 접어 둔다.
1. 업로드: 기준 음원, 합주 음원, 분석 구간(선택), 카운트인 자동 탐색 체크박스, 실행 버튼, 진행 표시
2. 한 줄 결론: 상태 배지(점수 없음) + 결론 한 문장 + 다음 합주에서 할 일 + 핵심 수치 3개(속도, 박자 어긋남(MAE), 문제 구간 수와 매칭률). Coverage 경고 시 눈에 띄게 표시
3. 곡 지도: 곡 전체를 N마디씩 겹치지 않게 묶어(사용자 입력, 기본 4) 상태를 색과 글자로 표시. 칸을 누르면 두 그래프가 해당 구간으로 확대
4. **템포 그래프:** x = 마디 또는 기준 시간(전환 가능), y = Tempo Deviation(%), 0선과 ±`flag_tempo_pct` 기준선
5. **타이밍 편차 그래프:** x = 템포 그래프와 같은 단위, y = δ(ms) 산점도, ±`flag_delta_ms` 기준선, 문제 구간 배경 강조
6. 문제 구간 카드: 마디 범위, 상태 배지, 설명, 연습 방법. 클릭 시 두 그래프가 해당 구간으로 확대
7. 자세히 보기(기본 접힘): 곡 전체 수치(MAE, RMSE, SD, Coverage, Tempo Deviation)와 구간별 상세 수치 표
8. (P1-1) 피드백 패널: LLM 설명 텍스트
9. (P1-2) 테이크 비교: 같은 기준 음원에 대한 여러 결과의 summary를 표와 막대그래프로 비교

8·9는 현재 구현에서 "자세히 보기" 안에 있다. 이 위치는 확정 전이다 (§14-10).

N마디 묶음은 화면에서만 다시 집계한다. 엔진 계산(4마디 창, 1마디 간격)과 §6 출력은 바뀌지 않는다.

---

## 9. P1-1 LLM 피드백

- 입력: summary, sections(플래그 있는 구간 우선), 해석 원칙
- 출력: 한국어, 구간별 2~4문장. 템포 문제와 타이밍 문제를 **구분해서** 설명
- 규칙(프롬프트에 포함):
  - 입력 JSON에 없는 수치를 만들지 않는다
  - 연주 실력 평가·점수 표현 금지. "기준 음원 대비 참고 지표"로 표현
  - 측정값은 밴드 전체 타이밍이며 악기별 판단을 하지 않는다
  - Coverage가 낮은 구간은 "신뢰도 낮음"을 명시
- API 키는 환경변수로만 읽는다 (코드·저장소에 키 금지). 모델·제공자는 14장 미정

---

## 10. 합성 데이터 생성기 — `synth/generate.py`

정답을 아는 테스트 데이터를 만든다. 출력: `perf.wav` + `truth.json`(각 기준 Onset의 기대 t_perf, 구간별 기대 r, 기대 δ).

### 타입 A: 타격음 합성 (타이밍 정답용)
- BPM·마디 수를 받아 킥/스네어/하이햇 샘플을 정해진 시각에 배치한 기준 트랙 생성
- 합주 트랙은 같은 패턴에 다음 변형을 적용: 전체 템포 배율, 구간별 템포 배율, 개별 타격 시점 이동(±ms)

### 타입 B: 실제 음원 가공 (템포 정답용)
- 기준 음원에 `librosa.effects.time_stretch` 적용
  - 주의: `rate > 1`이면 빨라짐. 5% 느리게(r=1.05) → `rate = 1/1.05`
- 구간별 다른 배율을 적용해 이어 붙인 버전
- 개별 타격 이동은 타입 B에서 하지 않는다 (믹스 음원에서 정답을 보장할 수 없음)

### 공통 교란 (Robustness용)
- 음량 −12dB, 백색잡음 SNR 30dB, 앞쪽 무음 0.5~3초, 스틱 카운트인 4회 삽입

---

## 11. 완료 기준 (pytest, `tests/`)

모든 허용 오차는 **초기 목표치**다. 실제로 측정해 보고 조정할 수 있으나, 조정 시 이 문서를 같이 고친다.

| ID | 입력 | 통과 조건 |
|---|---|---|
| T1 동일 음원 | ref vs ref | MAE(δ) < 5ms, coverage > 0.95, \|tempo_dev\| < 0.5% |
| T2 전체 템포 | A·B, r=1.05 | summary tempo_dev = −4.76% ± 0.5%p, MAE(δ) < 10ms, coverage > 0.9 |
| T3 구간 템포 | A, 1~8마디 r=1.00 / 9~16마디 r=1.10 | 각 구간 창의 tempo_dev가 기대값 ±1%p (경계 창 1개 제외) |
| T4 개별 타격 이동 | A, 임의 10개 타격 +40ms / −40ms | 해당 타격 δ가 정답 ±10ms, 나머지 \|δ\| < 10ms |
| T5 경계 | A, r=1.05 | 처음·끝 2마디 δ의 MAE < 15ms. 실패하면 `trend_pad_mode="odd"`로 재시험하고 결과 기록 |
| T6 카운트인 | T2 + 앞쪽 2초 무음 + 카운트인 | `use_subseq=true` 또는 `perf_start` 지정 시 T2 기준 통과 |
| T7 Robustness | T2 + 공통 교란 각각 | 교란 전 대비 MAE 변화 < 5ms, tempo_dev 변화 < 0.5%p |
| T8 1:1 매칭 | A, 16분음표 하이햇 밀집 구간 | 어떤 합주 Onset도 두 번 이상 매칭되지 않음, 매칭 쌍 t_perf 단조 증가 |
| T9 API | 3분 WAV 두 개로 `/analyze` | 200 응답, 스키마 검증 통과, 로컬에서 30초 이내 |

---

## 12. 실험 (`experiments/`)

| 실험 | 데이터 | 산출물 |
|---|---|---|
| 1 특징 추출 정확도 | 실제 합주 + 수동 주석 | Onset Precision/Recall/F1(허용 ±50ms), 시간 오차 분포 |
| 2 정렬 성능 | 실제 합주 + 수동 주석 | DTW 단독 vs DTW+정밀 매칭의 정렬 오차 비교 |
| 3 편차 분석 성능 | 합성 A·B | 정답 δ·r 대비 측정 오차 (T2~T5 수치 정리) |
| 4 반복 테이크 비교 | 같은 날 2~3 테이크 | 테이크별 summary 표와 그래프 |
| Robustness | 합성 + 교란 | T7 수치 정리 |

- 수동 주석: 곡별 30초 구간, 킥·스네어 등 강한 타격음 Onset. 형식 `data/annotations/<파일명>.csv` (`time_sec,label`)
- 데이터 분할: 파라미터 조정용과 평가용 파일을 분리하고, 목록을 `data/split.json`에 기록
- **오픈소스 대체 검증 범위 (2026-12-07 기록)**: 12/8 기능 동결 전 실제 합주 녹음 수급 불가로, 오픈소스 멀티트랙 데이터셋(**BabySlakh**, Manilow et al., CC BY 4.0)의 **단일 전체 믹스 WAV**(`mix.wav`, 22,050Hz 리샘플)로 준합성/가공 검증을 수행한다.
  - `tuning` (시연·Exp 4): `Track00004` (`babyslakh_t04_*`, 75초 4/4 정박, 3테이크 Type B + 카운트인/노이즈)
  - `evaluation` (Exp 1·2): `Track00011` (`babyslakh_t11_*`, 30초 분리 트랙, 독립 MIDI Kick/Snare 정답 90건 기준)
  - 실제 사람 연주 녹음(예: Cambridge-MT 1곡 30초 수동 주석)이 추가되면 `data/raw/` 및 `data/annotations/`에 투입해 동일 스크립트로 즉시 확장 가능하다.

---

## 13. 작업 순서와 일정 기준

의존 순서대로 진행한다.
1. `config`, `schema`, 합성 생성기(타입 A 먼저)
2. 엔진: 전처리 → 특징 → DTW → 매칭 → 템포/편차 → 지표. T1~T5, T8 통과
3. API `/analyze` + T9
4. 웹: 업로드 → 결과 JSON → 그래프 두 개 (합성 데이터로 끝까지 한 번 연결)
5. 실제 데이터 투입: 카운트인·잡음 대응(T6, T7), 수동 주석
6. 대시보드 완성(문제 구간 목록, 확대)
7. 파라미터 조정, 실험 1~4
8. P1-1 → P1-2 → P1-3

| 기준 | 시점 | 조치 |
|---|---|---|
| 웹 전환 | 12/5(토) 밤 | React에서 실제 데이터로 업로드→분석→그래프가 안 되면 Streamlit으로 전환 |
| 범위 축소 | 12/6(일) 밤 | MVP(1~6단계) 미완성 시 P1 제외, 실험 4는 2테이크 비교로 축소 |
| 기능 동결 | 12/8(화) 밤 | 이후 신규 기능 금지, 버그 수정만 |

---

## 14. 미정 사항 (구현 중 사람에게 확인)

1. **DTW 메모리:** librosa DTW는 전체 비용 행렬을 만든다. 3분 곡을 hop 512로 하면 약 7,750×7,750 행렬(float64 약 480MB)이 두 개 생긴다. 기본값을 `dtw_hop=1024`로 둔 이유. 정밀도 영향은 정밀 매칭이 보정한다고 가정하며 T2·T4로 확인한다.
2. **Onset 해상도:** `onset_detect` 결과는 hop 단위로 양자화된다. 기획서의 "프레임 약 23ms"는 DTW 기준이며, Onset 검출은 `onset_hop=128`(약 5.8ms)을 쓴다. 더 필요하면 피크 보간 검토.
3. **마디 정의:** 4/4 가정, beat_track 첫 박을 1마디 시작으로 둔다. 박자표가 다르거나 첫 박 검출이 틀리면 수동 입력 필요 여부 결정.
4. **trend 경계 패딩:** `odd`로 확정 (2026-12-05, T5 `r=1.05` 경계 MAE `reflect=30.75ms` vs `odd=5.35ms`, `docs/decisions.md` #4 참고). `"reflect"`는 비교·실험 옵션으로 유지.
5. **SD 분모:** N(`ddof=0`) vs N−1.
6. **문제 구간 기준값:** `flag_delta_ms`, `flag_tempo_pct`, `min_coverage`는 잠정값. 실제 데이터로 조정.
7. **DTW 특징 가중치·거리:** `onset_w`, cosine 거리. 실험 2에서 조정.
8. **LLM 제공자·모델·키 관리 방식.**
9. **분석 구간 지정 UI:** 초 단위 입력으로 충분한지, 파형 위 드래그가 필요한지.
10. **마디 묶음 집계와 결과 화면 배치:** 묶음의 "평가 제외" 판정 규칙(`docs/decisions.md` #11), AI 피드백·테이크 비교의 위치.
