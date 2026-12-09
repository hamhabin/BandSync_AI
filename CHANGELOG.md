# Changelog

이 파일은 **BandSync AI**의 모든 주요 변경사항을 기록합니다.  
형식은 [Keep a Changelog 1.1.0](https://keepachangelog.com/ko/1.1.0/)을 따르며, 버전은 `engine/schema.py`의 출력 계약 버전(`0.1.0` 기준)을 따릅니다.

> **3인 병렬 작업 운영 규칙 (충돌 방지 — 방안 A)**
> - **팀원 B(`#7, #8, #10`)·팀원 C(`#5, #6, #14`)**는 PR에서 `CHANGELOG.md`를 직접 수정하지 않고, 커밋 메시지·PR 본문에 관련 이슈 번호(`#번호`)만 명시합니다.
> - PR이 `main`에 머지될 때 **`[05] Git`(또는 안현준)**이 `[Unreleased]` 섹션에 일괄 정리합니다.
> - GitHub Issues와 중복되지 않도록 **실제 구현·검증 완료된 변경사항만** 기록하며, 스키마·API 변경점은 `Contract (Schema & API)`에 별도 표기합니다.

---

## [Unreleased]

### Added
- **[Engine / API / Web]** 분석 구간을 **마디(1순위)·분:초(2순위)·초(하위 호환)**로 지정하고 마디 카운트 신뢰성을 개선 (#4)
  - `POST /bars/preview` 엔드포인트 신설: 원곡 업로드 시 전체 기준 마디 경계(`bars[]`), `bpm_ref`, `offset_sec` 사전 추출 (`8803fa6`)
  - 부분 구간 분석(`ref_start`/`ref_end` 또는 `ref_bar_start`/`ref_bar_end`) 시에도 원곡 전체 기준 마디 번호를 유지하고 `0.0s` 로컬 좌표로 평행이동 (`5511fbf`)
  - `beats_per_bar`(4/4·3/4·6/8·2/4), `bpm_override`(×0.5/×2 보정), `bar1_start_sec`(1마디 시작 시각) 지원 (`5511fbf`, `8803fa6`)
  - `UploadPanel`에 자동 마디 미리보기, 박자표/BPM 보정, `마디` ↔ `분:초/초` 입력 탭 연동 (`4f19c1c`)
- **[Engine / API / Web]** 원곡·합주 **편곡 차이 자동 인지** 및 **다중 구간 제외** 지원 (#3)
  - `use_subseq=True`에서 `ref > perf`인 경우 역방향 Subsequence DTW(`X=perf, Y=ref`) 수행으로 원곡 인트로·페이드아웃 여분도 자동 스킵 (`5511fbf`)
  - `engine/arrangement.py` 신설: 끝부분 RMS 기반 **페이드아웃 자동 감지**(`meta.fadeout_ref_sec`) 및 DTW 경로 정체/고비용 기반 **편곡 차이 구간 자동 탐지**(`ref_only`, `perf_only`, `mismatch`) (`5511fbf`)
  - `exclude_ref_ranges`(JSON 다중 구간 배열) 및 `auto_exclude_arrangement` 지원: 제외 구간 경계에서 템포 회귀·타이밍 추세 세그먼트를 분할해 중간 솔로 삽입 등으로 인한 가짜 템포·타이밍 경고 방지 (`5511fbf`, `8803fa6`, `4f19c1c`)

- **[Web]** 두 그래프의 가로축을 **마디 ↔ 시간**으로 전환하는 `[마디 | 시간]` 버튼 (기본 마디, 선택값 저장, 툴팁에 마디·시간 함께 표시) (#7, `842d1a2`)
- **[Web]** 분석 결과를 사용자가 입력한 **N마디 묶음**(기본 4)으로 다시 묶어 보기. 재분석 없이 `web/src/lib/sectionGrouping.ts`에서 집계하고, 사용자가 제외한 구간은 화면에서 추정 (#8, `cda8efa`, `b6f74d9`, `328a482`, `e9010e9`)
- **[Web]** 결과 화면 재구성: **한 줄 결론 → 곡 지도 → 그래프 + 문제 구간 카드 → 자세히 보기(접힘)**, 규칙 기반 상태 배지 6종(점수 없음). `PracticeGuidePanel`은 문제 구간 카드에 통합 (#10, `ac45cb0`)
- **[Web]** 평가 제외 구간(`no_onsets`, `arrangement_diff`) 회색 표시 및 편곡 차이·페이드아웃 안내 (#2, #3, `c5b6518`)

### Changed
- **[Docs]** `SPEC.md` §8 화면 구성을 승인된 결과 화면 배치로 갱신하고 §14에 미정 사항 10번 추가, `docs/decisions.md` #10·#11 기록 (`bf06e65`, `1222d74`, `0730545`)

### Fixed
- **[Web]** 문제 구간 카드가 스크롤 목록에서 눌려 잘리던 CSS 수정 (#10, `3a61cbf`)
- **[Web]** 구간 제외 시 묶음 집계 오류 수정: 제외한 마디가 다시 판정되던 문제, 제외된 절반이 남은 절반의 템포 문제를 가리던 문제, 구제된 묶음이 평균 때문에 "안정"이 되던 문제 (#8, `b6f74d9`, `328a482`, `e9010e9`)
- **[Engine / API / Web]** 동일 음원 비교 시 무음·브레이크 구간에서 박자 매칭률 카드에 `"주의 (N)"`이 오탐되던 문제 해결 (#2)
  - `engine/metrics.py`: 기준 Onset이 0개인 구간(`sec_n_ref == 0`)에 `"low_coverage"` 대신 `"no_onsets"` 플래그 부여 (`5511fbf`)
  - `api/feedback.py`, `web/src/components/{SectionList,FeedbackPanel,TakeComparisonPanel}.tsx`, `web/src/lib/practice.ts`: `"no_onsets"`·`"arrangement_diff"` 단독 구간을 문제 구간 카운트·연습 가이드·AI 피드백 폴백에서 제외하고, `tempo_dev_pct=None` 시 `"속도 속도 측정 불가"` 문구 중복 제거 (`8803fa6`, `4f19c1c`)

### Contract (Schema & API)
- **[Schema]** `SectionFlag` 확장: `"timing" | "tempo" | "low_coverage" | "no_onsets" | "arrangement_diff"` (`engine/schema.py`, `web/src/types/analyze.ts`, `docs/fixtures/sample_analyze.json`, `SPEC.md` §5.9 동기화) (#2, #3)
- **[Schema]** `BarsPreviewResponse`, `ArrangementDiff`(`ArrangementDiffKind`), `AnalysisMeta.fadeout_ref_sec`, `AnalyzeResult.arrangement_diffs`, `meta.params.beats_per_bar` 추가 (#3, #4)
- **[API]** `POST /bars/preview` 추가 및 `POST /analyze` 선택 폼 파라미터 추가(`ref_bar_start`, `ref_bar_end`, `bpm_override`, `bar1_start_sec`, `exclude_ref_ranges`, `auto_exclude_arrangement`) (#3, #4)

---

## [0.1.0] - 2026-12-08

### Added
- **[Engine]** 순수 Python DSP 분석 엔진(`engine/`): 2단계 정렬(`dtw_hop=1024` Cosine DTW → `onset_hop=128` ±70ms 1:1 LIS 매칭), 4마디 슬라이딩 템포 회귀(`(1/r - 1) × 100%`), 이동 중앙값 추세(`odd` 경계 반사) 기반 순수 타이밍 편차(`δ = dt - trend`) 분리, `T1~T9` 합성 데이터 검증 게이트
- **[API]** FastAPI 백엔드(`api/main.py`, `api/feedback.py`): `/health`, `/analyze`(동기 스레드풀 + 임시 디렉터리 정리), `/feedback`(로컬 Ollama `exaone3.5:2.4b` / OpenAI 호환 API)
- **[Web]** React + Vite 대시보드(`web/`): 템포·타이밍 동기 확대 Plotly 차트, 문제 구간 목록, 연습 가이드, 멀티테이크 비교(`TakeComparisonPanel`), 다크/라이트 테마 토글 및 `TimelineInspector` (`07caca6`)
- **[Exp / Synth]** 결정론적 합성 데이터 생성기(`synth/generate.py`), BabySlakh(CC BY 4.0) 단일 믹스 3테이크 시연 빌더(`synth/build_demo_takes.py`), SPEC §12 실험 1·2·4 CSV/PNG 아카이브 (`030395e`)

### Docs
- **[Docs]** Windows 11 스마트 앱 컨트롤(`os error 4551`, `soxr_ext.pyd` DLL 차단) 대응 가이드 및 실행 방법 보강 (#1, `80f9c4e`, `d2786d6`)
- **[Docs]** 데모 GIF·아키텍처 다이어그램·BabySlakh CC BY 4.0 시연 음원 고지 반영 (`cc64f36`, `26fc138`, `0415f33`)
