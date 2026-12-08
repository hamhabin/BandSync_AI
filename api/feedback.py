"""P1-1 LLM feedback generator for BandSync AI (SPEC.md §7, §9).

Uses an OpenAI-compatible `/chat/completions` endpoint so local Ollama
(`exaone3.5:2.4b`, `qwen2.5:3b`), Colab tunnels, Groq, or OpenAI can be swapped
via environment variables without code changes.
"""

from __future__ import annotations

import math
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
from pydantic import BaseModel, ConfigDict

from engine.schema import AnalyzeResult, SectionMetrics

DEFAULT_OLLAMA_BASE_URL = "http://localhost:11434/v1"
DEFAULT_LLM_MODEL = "exaone3.5:2.4b"
DEFAULT_TIMEOUT_SEC = 180.0
MAX_FLAGGED_IN_PROMPT = 6
MAX_CLEAN_FALLBACK_IN_PROMPT = 2

_PROVIDER_DEFAULT_URLS: dict[str, str] = {
    "ollama": DEFAULT_OLLAMA_BASE_URL,
    "groq": "https://api.groq.com/openai/v1",
    "openai": "https://api.openai.com/v1",
    "gemini": "https://generativelanguage.googleapis.com/v1beta/openai",
}


class FeedbackConfigError(RuntimeError):
    """Raised when required LLM configuration or API key is missing."""


class FeedbackUpstreamError(RuntimeError):
    """Raised when the configured LLM endpoint is unreachable or returns an error."""


class FeedbackResponse(BaseModel):
    """Response contract for POST /feedback."""

    model_config = ConfigDict(extra="forbid")

    feedback: str
    model: str
    provider: str
    flagged_sections_count: int
    low_coverage_warning: bool


@dataclass(frozen=True)
class LLMConfig:
    provider: str
    base_url: str
    model: str
    api_key: str
    timeout_sec: float = DEFAULT_TIMEOUT_SEC


def _read_dotenv_if_present(env_path: Path | None = None) -> dict[str, str]:
    """Read key=value pairs from local `.env` without mutating `os.environ`."""
    target = env_path or (Path(__file__).resolve().parent.parent / ".env")
    if not target.is_file():
        return {}
    try:
        lines = target.read_text(encoding="utf-8").splitlines()
    except OSError:
        return {}

    parsed: dict[str, str] = {}
    for raw in lines:
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if key and val:
            parsed[key] = val
    return parsed


def load_llm_config(env_path: Path | None = None) -> LLMConfig:
    """Load LLM configuration from environment variables with non-mutating `.env` fallback."""
    dotenv = _read_dotenv_if_present(env_path)

    def _get(key: str) -> str:
        return (os.getenv(key) or dotenv.get(key) or "").strip()

    provider = (_get("LLM_PROVIDER") or "ollama").lower()
    base_url = (
        _get("LLM_BASE_URL") or _PROVIDER_DEFAULT_URLS.get(provider, DEFAULT_OLLAMA_BASE_URL)
    ).rstrip("/")
    model = _get("LLM_MODEL") or DEFAULT_LLM_MODEL

    timeout_raw = _get("LLM_TIMEOUT_SEC")
    timeout_sec = DEFAULT_TIMEOUT_SEC
    if timeout_raw:
        try:
            parsed_timeout = float(timeout_raw)
            if math.isfinite(parsed_timeout) and parsed_timeout > 0.0:
                timeout_sec = parsed_timeout
        except ValueError:
            timeout_sec = DEFAULT_TIMEOUT_SEC

    if provider == "ollama":
        api_key = _get("LLM_API_KEY") or "ollama"
    else:
        # Strict provider-scoped key lookup only (prevents cross-provider key leakage)
        api_key = _get("LLM_API_KEY") or _get(f"{provider.upper()}_API_KEY")
        if not api_key:
            raise FeedbackConfigError(
                f"LLM API key is missing for provider '{provider}'. "
                f"Set LLM_API_KEY or {provider.upper()}_API_KEY in your environment or .env file."
            )

    return LLMConfig(
        provider=provider,
        base_url=base_url,
        model=model,
        api_key=api_key,
        timeout_sec=max(5.0, timeout_sec),
    )


def _describe_tempo(tempo_dev_pct: float | None, bpm_ref: float) -> str:
    """Translate tempo deviation (%) into musical BPM feel without BPM/% confusion."""
    if tempo_dev_pct is None:
        return "측정 불가"
    bpm_perf = bpm_ref * (1.0 + tempo_dev_pct / 100.0)
    if abs(tempo_dev_pct) < 0.5:
        return f"원곡({bpm_ref:.1f} BPM)과 거의 같은 약 {bpm_perf:.1f} BPM"
    direction = "빠름" if tempo_dev_pct > 0 else "느림"
    return (
        f"약 {bpm_perf:.1f} BPM (원곡 {bpm_ref:.1f} BPM보다 {abs(tempo_dev_pct):.1f}% {direction})"
    )


def _describe_timing(mae_ms: float | None, sd_ms: float | None, bpm_ref: float) -> str:
    """Translate timing deviation (ms) into 16th-note rehearsal feel."""
    if mae_ms is None:
        return "박자 어긋남 측정 불가"
    sixteenth_ms = 60000.0 / bpm_ref / 4.0
    ratio_pct = (mae_ms / sixteenth_ms) * 100.0 if sixteenth_ms > 0 else 0.0
    base = f"평균 박자 어긋남 약 {mae_ms:.1f}ms (16분음표의 약 {ratio_pct:.0f}%)"
    if sd_ms is not None:
        return f"{base}, 박자 흔들림 폭 약 ±{sd_ms:.1f}ms"
    return base


def _format_section_line(sec: SectionMetrics, bpm_ref: float, include_match_rate: bool) -> str:
    """Format one section using plain musical Korean without stat/developer jargon."""
    issue_parts: list[str] = []
    if "tempo" in sec.flags:
        issue_parts.append("속도 변화 큼")
    if "timing" in sec.flags:
        issue_parts.append("박자 흔들림 큼")
    if not issue_parts and not include_match_rate:
        issue_parts.append("큰 이상 없음")

    issue_str = ", ".join(issue_parts) if issue_parts else "측정 참고"
    tempo_desc = _describe_tempo(sec.tempo_dev_pct, bpm_ref)
    timing_desc = _describe_timing(sec.mae_ms, sec.sd_ms, bpm_ref)
    match_note = (
        f" | 박자 매칭률 {sec.coverage * 100:.0f}%(신뢰도 낮음)" if include_match_rate else ""
    )
    return (
        f"- {sec.bar_start}~{sec.bar_end}마디 ({issue_str}): "
        f"속도 {tempo_desc} / {timing_desc}{match_note}"
    )


def _clean_markdown(text: str) -> str:
    """Strip common Markdown heading/bold markers so plain-text UI renders cleanly."""
    lines: list[str] = []
    for raw in text.splitlines():
        line = raw.lstrip()
        while line.startswith("#"):
            line = line[1:].lstrip()
        line = line.replace("**", "")
        lines.append(line)
    return "\n".join(lines).strip()


def _is_flagged_section(sec: SectionMetrics) -> bool:
    """Return True when a section has actionable or low-coverage flags."""
    return any(flag not in ("no_onsets", "arrangement_diff") for flag in sec.flags)


def build_feedback_messages(result: AnalyzeResult) -> list[dict[str, str]]:
    """Build SPEC §9 compliant, band-friendly system and user messages."""
    overall_low_cov = "low_coverage" in result.warnings
    bpm_ref = result.meta.bpm_ref
    sixteenth_ms = 60000.0 / bpm_ref / 4.0

    # Separate normal flagged sections vs low_coverage sections to prevent 2.4B cross-bleed
    flagged_sections = [sec for sec in result.sections if _is_flagged_section(sec)]
    measurable_clean = [sec for sec in result.sections if not sec.flags]
    selected_flagged = flagged_sections[:MAX_FLAGGED_IN_PROMPT]
    omitted_flagged = max(0, len(flagged_sections) - len(selected_flagged))
    clean_count = len(measurable_clean)

    normal_flagged = [sec for sec in selected_flagged if "low_coverage" not in sec.flags]
    low_cov_sections = [sec for sec in selected_flagged if "low_coverage" in sec.flags]

    system_prompt = (
        "당신은 합주실에서 밴드원들에게 연주 녹음 결과를 쉽고 친절하게 설명해 주는 조언자입니다.\n"
        "아래 규칙을 반드시 지키세요:\n"
        "1. 입력 데이터에 있는 숫자만 인용하세요. "
        "입력에 없는 숫자·마디·지표를 절대 만들어내지 마세요.\n"
        "2. 연주 실력 평가, 점수, 등급 표현(예: A등급, 잘함, 못함, 부족함, 80점)을 쓰지 마세요. "
        "첫 문장은 반드시 '기준 음원 대비 참고 지표로 보면,'으로 시작하세요.\n"
        "3. 측정값은 밴드 전체 합주 믹스 기준입니다. 드럼, 베이스, 기타, 보컬 등 특정 악기를 "
        "지목하거나 원인으로 판단하지 마세요.\n"
        "4. [참고용 구간 (측정 신뢰도 낮음)] 블록에 속한 구간과 전체 매칭률 낮음 경고가 있을 때만 "
        "'신뢰도 낮음'을 명시하세요. [집중 점검 구간 (측정 신뢰도 정상)] 구간에는 "
        "'신뢰도 낮음'이라는 말을 절대 붙이지 마세요.\n"
        "5. 한국어 합주 대화체로 작성하고, 각 구간은 2~3문장으로 간결하게 설명하세요. "
        "속도 문제(전체 BPM이 빨라지거나 처짐)와 타이밍 문제("
        "그 속도 안에서 박자가 들쭉날쭉 흔들림)를 반드시 구분해서 설명하세요.\n"
        "6. 다음 전문·개발 용어는 절대 쓰지 마세요: "
        "MAE, RMSE, SD, 표준편차, 커버리지, 데이터 포인트, 플래그, "
        "low_coverage, no_onsets, arrangement_diff, .wav\n"
        "7. '#', '**' 같은 마크다운 기호 없이 일반 텍스트로만 작성하세요."
    )

    s = result.summary
    overall_tempo_desc = _describe_tempo(s.tempo_dev_pct, bpm_ref)
    overall_timing_desc = _describe_timing(s.mae_ms, s.sd_ms, bpm_ref)
    overall_match_line = (
        f"- 전체 박자 매칭률: {s.coverage * 100:.0f}% "
        "(전체 매칭률 낮음 — 전체 요약에 '신뢰도 낮음' 명시 필수)\n"
        if overall_low_cov
        else f"- 전체 박자 매칭률: {s.coverage * 100:.0f}% (정상)\n"
    )

    blocks: list[str] = [
        "다음은 밴드 전체 합주 믹스를 기준 음원과 비교한 참고 수치입니다.\n",
        "[곡 기준 및 전체 요약]",
        f"- 원곡 기준 속도: {bpm_ref:.1f} BPM (16분음표 1칸 ≈ {sixteenth_ms:.0f}ms)",
        f"- 전체 합주 속도: {overall_tempo_desc}",
        f"- 전체 박자 흔들림: {overall_timing_desc}",
        overall_match_line.rstrip("\n"),
    ]

    if normal_flagged:
        blocks.append("\n[집중 점검 구간 (측정 신뢰도 정상)]")
        for sec in normal_flagged:
            blocks.append(_format_section_line(sec, bpm_ref, include_match_rate=False))

    if low_cov_sections:
        blocks.append("\n[참고용 구간 (측정 신뢰도 낮음)]")
        for sec in low_cov_sections:
            blocks.append(_format_section_line(sec, bpm_ref, include_match_rate=True))

    if not flagged_sections:
        blocks.append("\n[전체 구간 상태]")
        if measurable_clean:
            blocks.append(
                f"- 측정 가능한 {len(measurable_clean)}개 구간 모두 "
                "큰 속도·박자 이탈 없이 안정적입니다."
            )
            for sec in measurable_clean[:MAX_CLEAN_FALLBACK_IN_PROMPT]:
                blocks.append(_format_section_line(sec, bpm_ref, include_match_rate=False))
        else:
            blocks.append("- 측정 가능한 일반 연주 구간이 없습니다.")
    else:
        notes: list[str] = []
        if clean_count > 0:
            notes.append(f"나머지 {clean_count}개 구간은 기준 범위 내로 안정적")
        if omitted_flagged > 0:
            notes.append(f"외 {omitted_flagged}개 점검 구간 생략")
        if notes:
            blocks.append("\n[기타 구간 요약]")
            blocks.append("- " + " / ".join(notes))

    overall_summary_hint = (
        "전체 요약 (2~3문장, '기준 음원 대비 참고 지표로 보면,'으로 시작, "
        "속도 변화와 박자 흔들림을 구분하고 전체 '신뢰도 낮음' 명시)"
        if overall_low_cov
        else "전체 요약 (2~3문장, '기준 음원 대비 참고 지표로 보면,'으로 시작, "
        "속도 변화와 박자 흔들림을 구분)"
    )

    template_lines: list[str] = [
        "\n아래 항목 제목을 그대로 사용해 간결하게 작성하세요:",
        f"전체 요약: ({overall_summary_hint})",
    ]
    for sec in normal_flagged:
        template_lines.append(
            f"- {sec.bar_start}~{sec.bar_end}마디: "
            "(속도 변화와 박자 흔들림 구분, 2~3문장, '신뢰도 낮음' 표현 금지)"
        )
    for sec in low_cov_sections:
        template_lines.append(
            f"- {sec.bar_start}~{sec.bar_end}마디 (신뢰도 낮음): "
            "(속도 변화와 박자 흔들림 구분 + '신뢰도 낮음' 반드시 포함, 2~3문장)"
        )
    if not flagged_sections:
        template_lines.append("- 구간별 안내: (전체 구간이 안정적임을 2문장으로 정리)")

    blocks.extend(template_lines)

    user_prompt = "\n".join(blocks)
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]


def generate_feedback(result: AnalyzeResult, config: LLMConfig | None = None) -> FeedbackResponse:
    """Call OpenAI-compatible chat completions endpoint and return structured feedback."""
    cfg = config or load_llm_config()
    messages = build_feedback_messages(result)
    url = f"{cfg.base_url}/chat/completions"

    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {cfg.api_key}",
    }
    payload: dict[str, Any] = {
        "model": cfg.model,
        "messages": messages,
        "temperature": 0.2,
        "max_tokens": 650,
    }

    try:
        with httpx.Client(timeout=cfg.timeout_sec) as client:
            resp = client.post(url, json=payload, headers=headers)
    except httpx.ConnectError as exc:
        raise FeedbackUpstreamError(
            f"LLM 서버({cfg.base_url})에 연결할 수 없습니다. "
            "Ollama가 실행 중인지(또는 LLM_BASE_URL 설정) 확인해 주세요."
        ) from exc
    except httpx.TimeoutException as exc:
        raise FeedbackUpstreamError(
            f"LLM 응답 시간이 초과되었습니다({cfg.timeout_sec:.0f}초)."
        ) from exc
    except httpx.HTTPError as exc:
        raise FeedbackUpstreamError(f"LLM 요청 중 통신 오류가 발생했습니다: {exc}") from exc

    if resp.status_code >= 400:
        detail = resp.text[:300].strip()
        raise FeedbackUpstreamError(f"LLM 서버 오류 (HTTP {resp.status_code}): {detail}")

    try:
        body = resp.json()
        content = body["choices"][0]["message"]["content"]
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise FeedbackUpstreamError("LLM 응답 JSON 형식이 올바르지 않습니다.") from exc

    if not isinstance(content, str):
        raise FeedbackUpstreamError("LLM이 유효한 텍스트 피드백을 반환하지 않았습니다.")

    text = _clean_markdown(content)
    if not text:
        raise FeedbackUpstreamError("LLM이 빈 피드백을 반환했습니다.")

    flagged_count = sum(1 for sec in result.sections if _is_flagged_section(sec))
    low_cov = ("low_coverage" in result.warnings) or any(
        "low_coverage" in sec.flags for sec in result.sections
    )

    return FeedbackResponse(
        feedback=text,
        model=cfg.model,
        provider=cfg.provider,
        flagged_sections_count=flagged_count,
        low_coverage_warning=low_cov,
    )
