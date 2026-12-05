import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatClock } from "../lib/analysis";
import { DEFAULT_API_BASE_URL, checkApiHealth } from "../lib/api";
import type { AnalyzeRequestPayload } from "../types/analyze";

export type AppMode = "demo" | "upload";

interface UploadPanelProps {
  mode: AppMode;
  hasApiResult: boolean;
  onModeChange: (mode: AppMode) => void;
  onLoadDemo: () => void;
  onSubmitAnalyze: (payload: AnalyzeRequestPayload) => void;
  onCancelAnalyze: () => void;
  isLoading: boolean;
  elapsedSec: number;
  errorMessage: string | null;
}

function parseOptionalNonNegNumber(
  raw: string,
  label: string
): { value?: number; error?: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return {};
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { error: `${label}은(는) 0 이상의 숫자여야 합니다.` };
  }
  return { value: parsed };
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatOptionalClockHint(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 60) return null;
  return `= ${formatClock(num)}`;
}

export function UploadPanel({
  mode,
  hasApiResult,
  onModeChange,
  onLoadDemo,
  onSubmitAnalyze,
  onCancelAnalyze,
  isLoading,
  elapsedSec,
  errorMessage,
}: UploadPanelProps) {
  const [referenceFile, setReferenceFile] = useState<File | null>(null);
  const [performanceFile, setPerformanceFile] = useState<File | null>(null);
  const [refStart, setRefStart] = useState("");
  const [refEnd, setRefEnd] = useState("");
  const [perfStart, setPerfStart] = useState("");
  const [perfEnd, setPerfEnd] = useState("");
  const [useSubseq, setUseSubseq] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [apiHealthy, setApiHealthy] = useState<boolean | null>(null);
  const healthControllerRef = useRef<AbortController | null>(null);

  const runHealthCheck = () => {
    healthControllerRef.current?.abort();
    const controller = new AbortController();
    healthControllerRef.current = controller;
    setApiHealthy(null);
    void checkApiHealth(DEFAULT_API_BASE_URL, controller.signal).then((ok) => {
      if (!controller.signal.aborted) {
        setApiHealthy(ok);
      }
    });
  };

  useEffect(() => {
    setValidationError(null);
    if (mode !== "upload") {
      healthControllerRef.current?.abort();
      return;
    }
    runHealthCheck();
    return () => {
      healthControllerRef.current?.abort();
    };
  }, [mode]);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setValidationError(null);

    if (!referenceFile) {
      setValidationError("기준 음원(원곡) 파일(WAV/MP3)을 선택해 주세요.");
      return;
    }
    if (!performanceFile) {
      setValidationError("합주 녹음 파일(WAV/MP3)을 선택해 주세요.");
      return;
    }

    const rStart = parseOptionalNonNegNumber(refStart, "기준 음원 시작 시각");
    const rEnd = parseOptionalNonNegNumber(refEnd, "기준 음원 종료 시각");
    const pStart = parseOptionalNonNegNumber(perfStart, "합주 녹음 시작 시각");
    const pEnd = parseOptionalNonNegNumber(perfEnd, "합주 녹음 종료 시각");

    const firstError = rStart.error || rEnd.error || pStart.error || pEnd.error;
    if (firstError) {
      setValidationError(firstError);
      return;
    }

    if (
      rStart.value !== undefined &&
      rEnd.value !== undefined &&
      rStart.value >= rEnd.value
    ) {
      setValidationError("기준 음원 시작 시각은 종료 시각보다 작아야 합니다.");
      return;
    }

    if (
      pStart.value !== undefined &&
      pEnd.value !== undefined &&
      pStart.value >= pEnd.value
    ) {
      setValidationError("합주 녹음 시작 시각은 종료 시각보다 작아야 합니다.");
      return;
    }

    onSubmitAnalyze({
      reference: referenceFile,
      performance: performanceFile,
      ref_start: rStart.value,
      ref_end: rEnd.value,
      perf_start: pStart.value,
      perf_end: pEnd.value,
      use_subseq: useSubseq,
    });
  };

  const combinedError = validationError ?? errorMessage;
  const rStartHint = formatOptionalClockHint(refStart);
  const rEndHint = formatOptionalClockHint(refEnd);
  const pStartHint = formatOptionalClockHint(perfStart);
  const pEndHint = formatOptionalClockHint(perfEnd);

  return (
    <section className="panel upload-panel" aria-label="음원 입력 및 모드 선택">
      <div className="panel-header-row">
        <div>
          <h2 className="panel-title">1. 분석 입력</h2>
          <p className="panel-subtitle">
            기준 음원(원곡)과 합주 녹음을 비교하거나, 예시 합주 결과로 대시보드를
            먼저 체험해 볼 수 있습니다.
          </p>
        </div>
        <div className="mode-toggle" role="tablist" aria-label="분석 모드">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "demo"}
            className={`mode-btn ${mode === "demo" ? "active" : ""}`}
            onClick={() => onModeChange("demo")}
          >
            예시 결과 보기
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "upload"}
            className={`mode-btn ${mode === "upload" ? "active" : ""}`}
            onClick={() => onModeChange("upload")}
          >
            내 합주 분석하기{hasApiResult ? " ✓" : ""}
          </button>
        </div>
      </div>

      {mode === "demo" && (
        <div className="demo-banner">
          <div className="demo-banner-text">
            <span className="pill pill-info">샘플 예시</span>
            <span>
              예시 합주 결과를 표시 중입니다. 오른쪽 문제 구간을 눌러 그래프
              확대를 체험해 보세요.
            </span>
          </div>
          <div className="demo-banner-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onLoadDemo}
            >
              예시 초기화
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onModeChange("upload")}
            >
              {hasApiResult ? "내 분석 결과로 돌아가기" : "내 합주 녹음 분석하기"}
            </button>
          </div>
        </div>
      )}

      {/* Keep form mounted via hidden so file input DOM stays synced across mode switches */}
      <form
        className="upload-form"
        hidden={mode !== "upload"}
        onSubmit={handleSubmit}
      >
        <div className="api-status-bar">
          <div className="api-status-left">
            {apiHealthy === null && (
              <span className="status-dot status-checking">
                분석 서버 상태 확인 중…
              </span>
            )}
            {apiHealthy === true && (
              <span className="status-dot status-ok">분석 서버 연결됨</span>
            )}
            {apiHealthy === false && (
              <span className="status-dot status-offline">
                분석 서버가 꺼져 있습니다 (로컬 서버 실행 필요)
              </span>
            )}
            {apiHealthy === false && (
              <span className="api-endpoint-muted">
                ({DEFAULT_API_BASE_URL}/analyze)
              </span>
            )}
          </div>
          <div className="api-status-right">
            <button
              type="button"
              className="btn-link"
              onClick={runHealthCheck}
            >
              연결 다시 확인
            </button>
          </div>
        </div>

        <div className="upload-grid">
          <div className="file-field">
            <label htmlFor="ref-audio" className="field-label">
              기준 음원 (원곡) <span className="required">*</span>
            </label>
            <input
              id="ref-audio"
              type="file"
              accept=".wav,.mp3,audio/wav,audio/mpeg"
              disabled={isLoading}
              onChange={(e) => {
                setValidationError(null);
                setReferenceFile(e.target.files?.[0] ?? null);
              }}
            />
            <span className="field-hint">
              WAV, MP3 지원 (.m4a 음성메모는 변환 후 업로드)
            </span>
            {referenceFile && (
              <span className="file-meta">
                선택됨: {referenceFile.name} ({formatFileSize(referenceFile.size)})
              </span>
            )}
          </div>

          <div className="file-field">
            <label htmlFor="perf-audio" className="field-label">
              합주 녹음 <span className="required">*</span>
            </label>
            <input
              id="perf-audio"
              type="file"
              accept=".wav,.mp3,audio/wav,audio/mpeg"
              disabled={isLoading}
              onChange={(e) => {
                setValidationError(null);
                setPerformanceFile(e.target.files?.[0] ?? null);
              }}
            />
            <span className="field-hint">
              WAV, MP3 지원 (.m4a 음성메모는 변환 후 업로드)
            </span>
            {performanceFile && (
              <span className="file-meta">
                선택됨: {performanceFile.name} (
                {formatFileSize(performanceFile.size)})
              </span>
            )}
          </div>
        </div>

        <div className="range-section">
          <p className="range-guide">
            <strong>분석 구간 지정 (선택):</strong> 곡 전체 비교 시 비워두세요.
            후렴 등 특정 구간만 비교하거나 앞부분 잡담을 제외할 때만 초 단위로
            입력합니다.
          </p>
          <div className="range-grid">
            <div className="range-group">
              <span className="field-label">기준 음원(원곡) 구간</span>
              <div className="range-inputs">
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  aria-label="기준 음원 시작 시각 (초)"
                  placeholder="시작 (초)"
                  value={refStart}
                  disabled={isLoading}
                  onChange={(e) => {
                    setValidationError(null);
                    setRefStart(e.target.value);
                  }}
                />
                <span className="range-sep">~</span>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  aria-label="기준 음원 종료 시각 (초)"
                  placeholder="종료 (초)"
                  value={refEnd}
                  disabled={isLoading}
                  onChange={(e) => {
                    setValidationError(null);
                    setRefEnd(e.target.value);
                  }}
                />
              </div>
              {(rStartHint || rEndHint) && (
                <span className="clock-hint">
                  환산 시각: {rStartHint ?? "처음"} ~ {rEndHint ?? "끝"}
                </span>
              )}
            </div>

            <div className="range-group">
              <span className="field-label">합주 녹음 구간</span>
              <div className="range-inputs">
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  aria-label="합주 녹음 시작 시각 (초)"
                  placeholder="시작 (초)"
                  value={perfStart}
                  disabled={isLoading}
                  onChange={(e) => {
                    setValidationError(null);
                    setPerfStart(e.target.value);
                  }}
                />
                <span className="range-sep">~</span>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  aria-label="합주 녹음 종료 시각 (초)"
                  placeholder="종료 (초)"
                  value={perfEnd}
                  disabled={isLoading}
                  onChange={(e) => {
                    setValidationError(null);
                    setPerfEnd(e.target.value);
                  }}
                />
              </div>
              {(pStartHint || pEndHint) && (
                <span className="clock-hint">
                  환산 시각: {pStartHint ?? "처음"} ~ {pEndHint ?? "끝"}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="form-footer-row">
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={useSubseq}
              disabled={isLoading}
              onChange={(e) => setUseSubseq(e.target.checked)}
            />
            <span>
              <strong>카운트인 자동 건너뛰기</strong> — 합주 녹음 앞부분에 스틱
              카운트인(&apos;원, 투, 쓰리, 포&apos;)이나 여유 구간이 있을 때
              시작 지점을 자동으로 찾습니다{" "}
              <span className="inline-muted">
                (합주 녹음이 기준 음원보다 짧을 땐 적용되지 않음)
              </span>
            </span>
          </label>

          <div className="form-actions">
            {isLoading ? (
              <>
                <span
                  className="loading-indicator"
                  role="status"
                  aria-live="polite"
                >
                  <span className="spinner" aria-hidden="true" />
                  오디오 정렬 및 박자 분석 중… (3분 곡 기준 약 15~30초 소요 ·{" "}
                  {elapsedSec}초 경과)
                </span>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={onCancelAnalyze}
                >
                  취소
                </button>
              </>
            ) : (
              <button type="submit" className="btn btn-primary">
                분석 실행
              </button>
            )}
          </div>
        </div>

        {combinedError && (
          <div className="alert alert-error" role="alert">
            <strong>오류:</strong> {combinedError}
          </div>
        )}
      </form>
    </section>
  );
}
