"""SPEC.md §7 & §9 P1-1: POST /feedback prompt rules, security, and regression tests."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from api.feedback import (
    DEFAULT_TIMEOUT_SEC,
    FeedbackConfigError,
    build_feedback_messages,
    load_llm_config,
)
from api.main import app
from engine.schema import AnalyzeResult, SectionMetrics

FIXTURE_PATH = Path(__file__).resolve().parent.parent / "docs" / "fixtures" / "sample_analyze.json"


def _load_sample_result() -> AnalyzeResult:
    data = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    return AnalyzeResult.model_validate(data)


def test_feedback_prompt_musical_framing_and_section_separation() -> None:
    """B3 & S1: Musical BPM/16th-note phrasing, normal vs low_coverage split, no raw jargon."""
    sample = _load_sample_result()
    sample.warnings = ["low_coverage"]
    # Ensure one normal flagged section and one low_coverage flagged section
    sample.sections[0].flags = ["timing", "tempo"]
    sample.sections[1].flags = ["tempo", "low_coverage"]

    messages = build_feedback_messages(sample)
    assert len(messages) == 2
    sys_msg = messages[0]["content"]
    user_msg = messages[1]["content"]

    # Mandatory SPEC §9 rules in system prompt
    assert "입력 데이터에 있는 숫자만" in sys_msg
    assert "기준 음원 대비 참고 지표로 보면," in sys_msg
    assert "밴드 전체 합주 믹스" in sys_msg
    assert "신뢰도 낮음" in sys_msg
    assert "구분해서 설명" in sys_msg

    # Musical feel translations present in user prompt
    assert "BPM" in user_msg
    assert "16분음표" in user_msg
    assert "[집중 점검 구간 (측정 신뢰도 정상)]" in user_msg
    assert "[참고용 구간 (측정 신뢰도 낮음)]" in user_msg
    assert "전체 요약에 '신뢰도 낮음' 명시 필수" in user_msg

    # Raw developer/stat jargon must NOT leak into the user data block
    assert "tempo_dev_pct" not in user_msg
    assert "RMSE" not in user_msg
    assert ".wav" not in user_msg
    assert "low_coverage" not in user_msg

    # Normal block must not contain '신뢰도 낮음'
    normal_block = user_msg.split("[집중 점검 구간 (측정 신뢰도 정상)]")[1].split(
        "[참고용 구간 (측정 신뢰도 낮음)]"
    )[0]
    assert "신뢰도 낮음" not in normal_block


def test_feedback_prompt_notes_omitted_flagged_sections() -> None:
    """N1: When >6 sections are flagged, prompt explicitly notes omitted flagged count."""
    sample = _load_sample_result()
    sample.sections = [
        SectionMetrics(
            bar_start=i * 4 + 1,
            bar_end=(i + 1) * 4,
            mae_ms=55.0,
            rmse_ms=60.0,
            sd_ms=20.0,
            coverage=0.9,
            tempo_dev_pct=-6.0,
            flags=["timing", "tempo"],
        )
        for i in range(8)
    ]
    user_msg = build_feedback_messages(sample)[1]["content"]
    assert "외 2개 점검 구간 생략" in user_msg


def test_feedback_excludes_no_onsets_only_sections_from_flagged(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Issue #2/#3 B1: 'no_onsets'/'arrangement_diff' sections are excluded from prompt & counts."""
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("LLM_MODEL", "exaone3.5:2.4b")

    sample = _load_sample_result()
    for sec in sample.sections:
        sec.flags = []
    sample.warnings = []
    sample.summary.tempo_dev_pct = None
    sample.sections[0].flags = ["no_onsets"]
    sample.sections[0].mae_ms = None
    sample.sections[0].rmse_ms = None
    sample.sections[0].sd_ms = None
    sample.sections[0].tempo_dev_pct = None
    sample.sections[0].coverage = 0.0
    if len(sample.sections) >= 2:
        sample.sections[1].flags = ["arrangement_diff"]
        sample.sections[1].mae_ms = None
        sample.sections[1].tempo_dev_pct = None

    messages = build_feedback_messages(sample)
    user_msg = messages[1]["content"]
    assert "[집중 점검 구간" not in user_msg
    assert "[전체 구간 상태]" in user_msg
    assert "no_onsets" not in user_msg
    assert "arrangement_diff" not in user_msg
    assert "속도 속도" not in user_msg
    assert f"{sample.sections[0].bar_start}~{sample.sections[0].bar_end}마디" not in user_msg
    if len(sample.sections) >= 2:
        assert f"{sample.sections[1].bar_start}~{sample.sections[1].bar_end}마디" not in user_msg

    class _FakeResp:
        status_code = 200
        text = ""

        @staticmethod
        def json() -> dict[str, Any]:
            return {
                "choices": [
                    {
                        "message": {
                            "content": "기준 음원 대비 참고 지표로 보면, 전체 합주가 안정적입니다."
                        }
                    }
                ]
            }

    class _FakeClient:
        def __init__(self, timeout: float = 180.0) -> None:
            pass

        def __enter__(self) -> _FakeClient:
            return self

        def __exit__(self, *_args: Any) -> None:
            return None

        def post(self, *_args: Any, **_kwargs: Any) -> _FakeResp:
            return _FakeResp()

    monkeypatch.setattr("api.feedback.httpx.Client", _FakeClient)

    with TestClient(app) as client:
        resp = client.post("/feedback", json=sample.model_dump())

    assert resp.status_code == 200, resp.text
    assert resp.json()["flagged_sections_count"] == 0


def test_post_feedback_success_with_mocked_ollama(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """POST /feedback calls OpenAI-compatible endpoint and returns FeedbackResponse."""
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("LLM_BASE_URL", "http://localhost:11434/v1")
    monkeypatch.setenv("LLM_MODEL", "exaone3.5:2.4b")

    captured: dict[str, Any] = {}

    class _FakeResp:
        status_code = 200
        text = ""

        @staticmethod
        def json() -> dict[str, Any]:
            return {
                "choices": [
                    {
                        "message": {
                            "content": (
                                "기준 음원 대비 참고 지표로 보면, 밴드 전체 속도와 박자가 "
                                "안정적입니다."
                            )
                        }
                    }
                ]
            }

    class _FakeClient:
        def __init__(self, timeout: float = 180.0) -> None:
            captured["timeout"] = timeout

        def __enter__(self) -> _FakeClient:
            return self

        def __exit__(self, *_args: Any) -> None:
            return None

        def post(
            self,
            url: str,
            json: dict[str, Any] | None = None,
            headers: dict[str, str] | None = None,
        ) -> _FakeResp:
            captured["url"] = url
            captured["json"] = json
            captured["headers"] = headers
            return _FakeResp()

    monkeypatch.setattr("api.feedback.httpx.Client", _FakeClient)

    sample = _load_sample_result()
    with TestClient(app) as client:
        resp = client.post("/feedback", json=sample.model_dump())

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["model"] == "exaone3.5:2.4b"
    assert body["provider"] == "ollama"
    assert "기준 음원 대비 참고 지표" in body["feedback"]
    assert captured["url"] == "http://localhost:11434/v1/chat/completions"
    assert captured["json"]["model"] == "exaone3.5:2.4b"


def test_b1_no_cross_provider_key_leakage_and_dotenv_isolation(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    """B1: Cloud provider must NOT borrow OPENAI_API_KEY/GEMINI_API_KEY or mutate os.environ."""
    fake_env = tmp_path / ".env"
    fake_env.write_text("LLM_API_KEY=from-dotenv-secret\n", encoding="utf-8")

    # 1. Reading .env must NOT mutate global os.environ
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    cfg = load_llm_config(env_path=fake_env)
    assert cfg.api_key == "from-dotenv-secret"
    assert "LLM_API_KEY" not in os.environ

    # 2. Cross-provider isolation: groq with ONLY OPENAI_API_KEY set must fail with 503
    monkeypatch.setattr("api.feedback._read_dotenv_if_present", lambda _p=None: {})
    monkeypatch.setenv("LLM_PROVIDER", "groq")
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.delenv("GROQ_API_KEY", raising=False)
    monkeypatch.setenv("OPENAI_API_KEY", "sk-do-not-leak-to-groq")
    monkeypatch.setenv("GEMINI_API_KEY", "gm-do-not-leak-to-groq")

    with pytest.raises(FeedbackConfigError, match="missing"):
        load_llm_config()

    sample = _load_sample_result()
    with TestClient(app) as client:
        resp = client.post("/feedback", json=sample.model_dump())
    assert resp.status_code == 503


@pytest.mark.parametrize("raw_content", [None, "", "   ", "### ** **"])
def test_b2_null_or_empty_llm_content_returns_502(
    monkeypatch: pytest.MonkeyPatch,
    raw_content: Any,
) -> None:
    """B2: message.content=None or empty must return HTTP 502, never literal 'None'."""
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("LLM_BASE_URL", "http://localhost:11434/v1")

    class _NullResp:
        status_code = 200
        text = ""

        @staticmethod
        def json() -> dict[str, Any]:
            return {"choices": [{"message": {"content": raw_content}}]}

    class _NullClient:
        def __init__(self, timeout: float = 180.0) -> None:
            self.timeout = timeout

        def __enter__(self) -> _NullClient:
            return self

        def __exit__(self, *_args: Any) -> None:
            return None

        def post(self, *_args: Any, **_kwargs: Any) -> _NullResp:
            return _NullResp()

    monkeypatch.setattr("api.feedback.httpx.Client", _NullClient)

    sample = _load_sample_result()
    with TestClient(app) as client:
        resp = client.post("/feedback", json=sample.model_dump())
    assert resp.status_code == 502


def test_post_feedback_returns_502_when_ollama_unreachable(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Unreachable local Ollama server returns HTTP 502 with actionable detail."""
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("LLM_BASE_URL", "http://127.0.0.1:11434/v1")

    class _FailingClient:
        def __init__(self, timeout: float = 180.0) -> None:
            self.timeout = timeout

        def __enter__(self) -> _FailingClient:
            return self

        def __exit__(self, *_args: Any) -> None:
            return None

        def post(self, *_args: Any, **_kwargs: Any) -> Any:
            raise httpx.ConnectError("connection refused")

    monkeypatch.setattr("api.feedback.httpx.Client", _FailingClient)

    sample = _load_sample_result()
    with TestClient(app) as client:
        resp = client.post("/feedback", json=sample.model_dump())
    assert resp.status_code == 502
    assert "Ollama" in resp.json()["detail"]


@pytest.mark.parametrize("bad_timeout", ["inf", "-inf", "nan", "-10", "not-a-number"])
def test_n2_non_finite_timeout_falls_back_to_default(
    monkeypatch: pytest.MonkeyPatch,
    bad_timeout: str,
) -> None:
    """N2: Non-finite or negative LLM_TIMEOUT_SEC falls back cleanly to DEFAULT_TIMEOUT_SEC."""
    monkeypatch.setattr("api.feedback._read_dotenv_if_present", lambda _p=None: {})
    monkeypatch.setenv("LLM_PROVIDER", "ollama")
    monkeypatch.setenv("LLM_TIMEOUT_SEC", bad_timeout)
    cfg = load_llm_config()
    assert cfg.timeout_sec == DEFAULT_TIMEOUT_SEC
