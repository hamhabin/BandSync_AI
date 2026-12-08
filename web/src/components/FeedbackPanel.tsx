import { useEffect, useRef, useState } from "react";
import { requestFeedback } from "../lib/api";
import type { AnalyzeResult, FeedbackResponse } from "../types/analyze";

interface FeedbackPanelProps {
  sessionId: string;
  result: AnalyzeResult;
}

export function FeedbackPanel({ sessionId, result }: FeedbackPanelProps) {
  const [feedbackData, setFeedbackData] = useState<FeedbackResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isLoading) {
      setElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
    return () => window.clearInterval(id);
  }, [isLoading]);

  useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setFeedbackData(null);
    setErrorMsg(null);
    setIsLoading(false);
  }, [sessionId]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleGenerate = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    setErrorMsg(null);

    try {
      const res = await requestFeedback(result, undefined, controller.signal);
      if (abortRef.current === controller) {
        setFeedbackData(res);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      if (abortRef.current === controller) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "AI 피드백 생성 중 알 수 없는 오류가 발생했습니다."
        );
      }
    } finally {
      if (abortRef.current === controller) {
        setIsLoading(false);
        abortRef.current = null;
      }
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsLoading(false);
  };

  const flaggedCount = result.sections.filter((s) =>
    s.flags.some((f) => f !== "no_onsets" && f !== "arrangement_diff")
  ).length;

  return (
    <section className="panel feedback-panel" aria-label="AI 합주 피드백">
      <div className="feedback-header">
        <div>
          <h2 className="panel-title">AI 합주 피드백 (참고 설명)</h2>
          <p className="feedback-subtitle">
            기준 음원 대비 전체 믹스 수치를 바탕으로 문제 구간({flaggedCount}개)을
            중심으로 속도(템포)와 박자 흔들림(타이밍)을 구분해 정리합니다.
          </p>
        </div>
        <div className="feedback-actions">
          {isLoading && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleCancel}
            >
              취소
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleGenerate}
            disabled={isLoading}
          >
            {isLoading
              ? `피드백 생성 중... (${elapsedSec}초)`
              : feedbackData
                ? "피드백 다시 생성"
                : "AI 피드백 생성"}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="feedback-error" role="alert">
          <strong>피드백 생성 오류:</strong> {errorMsg}
        </div>
      )}

      {feedbackData ? (
        <div className="feedback-body">
          {feedbackData.low_coverage_warning && (
            <div className="feedback-warn">
              일부 구간 또는 전체의 박자 매칭률이 낮아 해당 수치는 신뢰도가 낮을
              수 있습니다.
            </div>
          )}
          <div className="feedback-text">{feedbackData.feedback}</div>
          <div className="feedback-meta">
            <span>
              모델: <strong>{feedbackData.model}</strong> ({feedbackData.provider})
            </span>
            <span>
              기준 음원 대비 참고 지표 · 악기별 분리가 아닌 밴드 전체 믹스 기준
            </span>
          </div>
        </div>
      ) : (
        !isLoading &&
        !errorMsg && (
          <p className="feedback-placeholder">
            상단의 <strong>AI 피드백 생성</strong> 버튼을 누르면 로컬 LLM(Ollama)이
            현재 분석 결과를 한국어로 요약해 줍니다.
          </p>
        )
      )}
    </section>
  );
}
