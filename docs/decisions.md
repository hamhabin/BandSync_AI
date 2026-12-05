# BandSync AI — SPEC 14장 미정 사항 및 의사결정 로그

> `SPEC.md`에 없는 결정은 임의로 정하지 않고 여기에 기록한 뒤 실험 수치와 팀 합의로 확정한다.

| # | 항목 (`SPEC.md` 14장) | 현재 기본값 | 상태 | 실험 근거 / 결정 내용 |
|---|---|---|---|---|
| 1 | **DTW 메모리 (`dtw_hop`)** | `1024` (≈46ms) | **확정 권장 (T9 통과)** | 3분 WAV 2개 FastAPI `/analyze` T9 실측: **7.61초** (30초 목표 대비 4배 여유), `tempo_dev=-4.76%`, `MAE=6.67ms`, `cov=1.000` |
| 2 | **Onset 해상도 (`onset_hop`)** | `128` (≈5.8ms) | 잠정 | T4(±10ms) 부족 시 피크 보간 검토 |
| 3 | **마디 정의 (`beats_per_bar`)** | `4` (4/4 가정, 첫 박=1마디) | 잠정 | 실제 데이터 첫 박 검출 오류 시 수동 입력 필요 여부 결정 |
| 4 | **trend 경계 패딩 (`trend_pad_mode`)** | **`"odd"`** (구 `"reflect"`) | **확정 (2026-12-05 사용자 승인)** | **독립 실측 (`r=1.05`)**: **T5 경계 2마디 MAE** `reflect=30.75ms` (FAIL) vs **`odd=5.35ms`** (PASS), **T2A 전체 MAE** `reflect=10.29ms` (FAIL) vs **`odd=3.92ms`** (PASS), **T2B 전체 MAE** `reflect=13.65ms` (FAIL) vs **`odd=6.71ms`** (PASS). `[01] Core` 리뷰 반영 시 `engine/config.py`, `SPEC.md` §4, `tests/test_schema_and_config.py`, `docs/fixtures/sample_analyze.json` 기본값을 `"odd"`로 일괄 전환 |
| 5 | **SD 분모 (`sd_ddof`)** | `0` (N) | 잠정 | N(`0`) vs N-1(`1`) 팀 합의 필요 |
| 6 | **문제 구간 기준값** | `50ms` / `5%` / `cov 0.6` | 잠정 | 실제 합주 데이터 투입 후 분포 보고 조정 |
| 7 | **DTW 가중치·거리** | `onset_w=1.0`, `cosine` | 잠정 | 실험 2(정렬 성능) 결과로 튜닝 |
| 8 | **LLM 제공자·모델 (P1-1)** | `ollama` / `exaone3.5:2.4b` (OpenAI 호환) | **확정 (2026-12-06 사용자 승인)** | 로컬 무료 오픈소스(`Ollama`, `LLM_BASE_URL=http://localhost:11434/v1`) 기본 채택. 2GB VRAM 환경 및 한국어 합주 피드백 품질 기준 `exaone3.5:2.4b` 기본, `.env`로 `qwen2.5:3b`/Colab/Groq 1줄 교체 가능 |
| 9 | **분석 구간 지정 UI** | 초 단위 숫자 입력 | 잠정 | 12/5 MVP는 숫자 입력 우선, 여유 시 파형 드래그 검토 |
