import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatClock } from "../lib/analysis";
import { DEFAULT_API_BASE_URL, checkApiHealth, previewBars } from "../lib/api";
import type {
  AnalyzeRequestPayload,
  BarBoundary,
  BarsPreviewResponse,
} from "../types/analyze";
import "./UploadPanel.css";

export type AppMode = "demo" | "upload";
type RefRangeMode = "bars" | "time";

interface ExcludeRangeDraft {
  id: string;
  start: string;
  end: string;
}

interface UploadPanelProps {
  isOpen: boolean;
  onClose: () => void;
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

const TIME_SIGNATURE_OPTIONS = [
  { label: "4/4", beats: 4 },
  { label: "3/4", beats: 3 },
  { label: "6/8", beats: 6 },
  { label: "2/4", beats: 2 },
] as const;

/**
 * Parse `mm:ss`, `mm:ss.s`, or plain non-negative seconds string (e.g. "2:35", "1:04.5", "155").
 */
function parseTimeInput(
  raw: string,
  label: string
): { value?: number; error?: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return {};

  if (trimmed.includes(":")) {
    const parts = trimmed.split(":");
    if (parts.length !== 2) {
      return {
        error: `${label}은(는) '분:초'(예: 1:30, 1:04.5) 또는 초 단위 숫자여야 합니다.`,
      };
    }
    const [minStr, secStr] = parts;
    if (!/^\d+$/.test(minStr) || !/^\d+(\.\d+)?$/.test(secStr)) {
      return {
        error: `${label}의 '분:초' 형식이 올바르지 않습니다 (예: 1:30, 0:45.5).`,
      };
    }
    const mins = Number(minStr);
    const secs = Number(secStr);
    if (!Number.isFinite(mins) || !Number.isFinite(secs) || secs >= 60) {
      return {
        error: `${label}의 초 부분은 60 미만이어야 합니다 (예: 1:30).`,
      };
    }
    return { value: Number((mins * 60 + secs).toFixed(3)) };
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return {
      error: `${label}은(는) 0 이상의 초 숫자 또는 '분:초'(예: 1:30)여야 합니다.`,
    };
  }
  return { value: parsed };
}

function parseOptionalPositiveInt(
  raw: string,
  label: string
): { value?: number; error?: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return {};
  if (!/^\d+$/.test(trimmed)) {
    return { error: `${label}은(는) 1 이상의 정수여야 합니다.` };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    return { error: `${label}은(는) 1 이상의 정수여야 합니다.` };
  }
  return { value: parsed };
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatOptionalClockHint(raw: string): string | null {
  const parsed = parseTimeInput(raw, "");
  if (parsed.error || parsed.value === undefined) return null;
  if (parsed.value >= 60) {
    return formatClock(parsed.value, parsed.value % 1 !== 0);
  }
  return `${parsed.value.toFixed(1)}초`;
}

function formatBarTimeHint(
  barStartRaw: string,
  barEndRaw: string,
  bars: BarBoundary[] | undefined
): string | null {
  if (!bars || bars.length === 0) return null;
  const s = parseOptionalPositiveInt(barStartRaw, "");
  const e = parseOptionalPositiveInt(barEndRaw, "");
  if (s.error || e.error || (s.value === undefined && e.value === undefined)) {
    return null;
  }

  const startBarNum = s.value ?? bars[0].bar;
  const endBarNum = e.value ?? bars[bars.length - 1].bar;
  const startBar = bars.find((b) => b.bar === startBarNum);
  const endBar = bars.find((b) => b.bar === endBarNum);

  if (!startBar && !endBar) return null;
  const startLabel = startBar
    ? formatClock(startBar.ref_start, true)
    : `${startBarNum}마디`;
  const endLabel = endBar
    ? formatClock(endBar.ref_end, true)
    : `${endBarNum}마디`;
  return `= ${startLabel} ~ ${endLabel}`;
}

function formatSafeClock(sec: number): string {
  const clamped = Math.max(0, sec);
  const totalTenths = Math.round(clamped * 10);
  const mins = Math.floor(totalTenths / 600);
  const remTenths = totalTenths % 600;
  const remSecStr = (remTenths / 10).toFixed(1);
  if (mins === 0) return remSecStr;
  return `${mins}:${remSecStr.padStart(4, "0")}`;
}

function newExcludeDraft(start = "", end = ""): ExcludeRangeDraft {
  return {
    id: `ex-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    start,
    end,
  };
}

export function UploadPanel({
  isOpen,
  onClose,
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

  // Issue #4: Reference bar preview & meter/BPM/bar1 controls
  const [beatsPerBar, setBeatsPerBar] = useState<number>(4);
  const [bpmOverride, setBpmOverride] = useState<number | undefined>(undefined);
  const [bpmInput, setBpmInput] = useState<string>("");
  const [bar1StartInput, setBar1StartInput] = useState<string>("");
  const [bar1StartSec, setBar1StartSec] = useState<number | undefined>(
    undefined
  );
  const [barsPreview, setBarsPreview] = useState<BarsPreviewResponse | null>(
    null
  );
  const [isPreviewLoading, setIsPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewAbortRef = useRef<AbortController | null>(null);

  // Issue #4: Analysis range inputs (1st-class bar mode vs time mode)
  const [refRangeMode, setRefRangeMode] = useState<RefRangeMode>("bars");
  const [refBarStart, setRefBarStart] = useState("");
  const [refBarEnd, setRefBarEnd] = useState("");
  const [refStart, setRefStart] = useState("");
  const [refEnd, setRefEnd] = useState("");
  const [perfStart, setPerfStart] = useState("");
  const [perfEnd, setPerfEnd] = useState("");

  // Issue #3: Arrangement auto-exclude & multi-range exclusions
  const [useSubseq, setUseSubseq] = useState(false);
  const [autoExcludeArrangement, setAutoExcludeArrangement] = useState(true);
  const [excludeDrafts, setExcludeDrafts] = useState<ExcludeRangeDraft[]>([]);
  const [excludeBarStart, setExcludeBarStart] = useState("");
  const [excludeBarEnd, setExcludeBarEnd] = useState("");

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
    if (!isOpen) {
      healthControllerRef.current?.abort();
      return;
    }
    runHealthCheck();
    return () => {
      healthControllerRef.current?.abort();
    };
  }, [isOpen, mode]);

  // Trigger /bars/preview automatically when referenceFile or bar grid overrides change
  useEffect(() => {
    previewAbortRef.current?.abort();
    if (!referenceFile) {
      setBarsPreview(null);
      setPreviewError(null);
      setIsPreviewLoading(false);
      return;
    }

    const controller = new AbortController();
    previewAbortRef.current = controller;
    setIsPreviewLoading(true);
    setPreviewError(null);

    void previewBars(
      {
        reference: referenceFile,
        beats_per_bar: beatsPerBar,
        bpm_override: bpmOverride,
        bar1_start_sec: bar1StartSec,
      },
      DEFAULT_API_BASE_URL,
      controller.signal
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setBarsPreview(res);
          if (bpmOverride === undefined) {
            setBpmInput(res.bpm_ref.toFixed(1));
          }
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (!controller.signal.aborted) {
          setBarsPreview(null);
          setPreviewError(
            err instanceof Error
              ? err.message
              : "원곡 마디 미리보기 중 오류가 발생했습니다."
          );
        }
      })
      .finally(() => {
        if (previewAbortRef.current === controller) {
          setIsPreviewLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [referenceFile, beatsPerBar, bpmOverride, bar1StartSec]);

  const applyBpmFactor = (factor: number) => {
    const base = bpmOverride ?? barsPreview?.bpm_ref;
    if (!base || !Number.isFinite(base)) return;
    const next = Number((base * factor).toFixed(2));
    if (next >= 20 && next <= 400) {
      setPreviewError(null);
      setBpmOverride(next);
      setBpmInput(next.toFixed(1));
    } else {
      setPreviewError("보정된 BPM은 20~400 범위여야 합니다.");
    }
  };

  const applyManualBpm = () => {
    const trimmed = bpmInput.trim();
    if (trimmed === "") {
      setPreviewError(null);
      setBpmOverride(undefined);
      return;
    }
    const val = Number(trimmed);
    if (!Number.isFinite(val) || val < 20 || val > 400) {
      setPreviewError("BPM은 20~400 사이의 숫자여야 합니다.");
      return;
    }
    if (
      bpmOverride === undefined &&
      barsPreview &&
      Math.abs(val - Number(barsPreview.bpm_ref.toFixed(1))) < 1e-6
    ) {
      setPreviewError(null);
      return;
    }
    setPreviewError(null);
    setBpmOverride(val);
  };

  const applyBar1Start = () => {
    const parsed = parseTimeInput(bar1StartInput, "1마디 시작 시각");
    if (parsed.error) {
      setPreviewError(parsed.error);
      return;
    }
    setPreviewError(null);
    setBar1StartSec(parsed.value);
  };

  const handleAddExcludeByBars = () => {
    if (!barsPreview || barsPreview.bars.length === 0) return;
    const s = parseOptionalPositiveInt(excludeBarStart, "제외 시작 마디");
    const e = parseOptionalPositiveInt(excludeBarEnd, "제외 끝 마디");
    if (s.error || e.error || s.value === undefined || e.value === undefined) {
      setValidationError(
        s.error ?? e.error ?? "제외할 시작/끝 마디 번호를 모두 입력해 주세요."
      );
      return;
    }
    if (s.value > e.value) {
      setValidationError("제외 시작 마디는 끝 마디보다 작거나 같아야 합니다.");
      return;
    }
    const startBar = barsPreview.bars.find((b) => b.bar === s.value);
    const endBar = barsPreview.bars.find((b) => b.bar === e.value);
    if (!startBar || !endBar) {
      setValidationError(
        `미리보기 마디 범위(1~${barsPreview.bars.length}마디) 안에서 선택해 주세요.`
      );
      return;
    }
    setValidationError(null);
    setExcludeDrafts((prev) => [
      ...prev,
      newExcludeDraft(
        formatSafeClock(startBar.ref_start),
        formatSafeClock(endBar.ref_end)
      ),
    ]);
    setExcludeBarStart("");
    setExcludeBarEnd("");
  };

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
    if (previewError) {
      setValidationError(previewError);
      return;
    }

    let nextRefStart: number | undefined;
    let nextRefEnd: number | undefined;
    let nextRefBarStart: number | undefined;
    let nextRefBarEnd: number | undefined;

    if (refRangeMode === "bars") {
      const bStart = parseOptionalPositiveInt(refBarStart, "기준 음원 시작 마디");
      const bEnd = parseOptionalPositiveInt(refBarEnd, "기준 음원 끝 마디");
      const barErr = bStart.error || bEnd.error;
      if (barErr) {
        setValidationError(barErr);
        return;
      }
      if (
        bStart.value !== undefined &&
        bEnd.value !== undefined &&
        bStart.value > bEnd.value
      ) {
        setValidationError("기준 음원 시작 마디는 끝 마디보다 작거나 같아야 합니다.");
        return;
      }
      nextRefBarStart = bStart.value;
      nextRefBarEnd = bEnd.value;
    } else {
      const rStart = parseTimeInput(refStart, "기준 음원 시작 시각");
      const rEnd = parseTimeInput(refEnd, "기준 음원 종료 시각");
      const refErr = rStart.error || rEnd.error;
      if (refErr) {
        setValidationError(refErr);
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
      nextRefStart = rStart.value;
      nextRefEnd = rEnd.value;
    }

    const pStart = parseTimeInput(perfStart, "합주 녹음 시작 시각");
    const pEnd = parseTimeInput(perfEnd, "합주 녹음 종료 시각");
    const perfErr = pStart.error || pEnd.error;
    if (perfErr) {
      setValidationError(perfErr);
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

    // Parse & validate exclude_ref_ranges
    const parsedExcludes: [number, number][] = [];
    for (let idx = 0; idx < excludeDrafts.length; idx += 1) {
      const row = excludeDrafts[idx];
      const hasStart = row.start.trim() !== "";
      const hasEnd = row.end.trim() !== "";
      if (!hasStart && !hasEnd) continue;
      if (!hasStart || !hasEnd) {
        setValidationError(
          `중간 제외 구간 #${idx + 1}의 시작과 종료 시각을 모두 입력해 주세요.`
        );
        return;
      }
      const exStart = parseTimeInput(row.start, `제외 구간 #${idx + 1} 시작`);
      const exEnd = parseTimeInput(row.end, `제외 구간 #${idx + 1} 종료`);
      if (exStart.error || exEnd.error) {
        setValidationError(exStart.error ?? exEnd.error ?? null);
        return;
      }
      if (
        exStart.value === undefined ||
        exEnd.value === undefined ||
        exStart.value >= exEnd.value
      ) {
        setValidationError(
          `중간 제외 구간 #${idx + 1}의 시작 시각은 종료 시각보다 작아야 합니다.`
        );
        return;
      }
      parsedExcludes.push([exStart.value, exEnd.value]);
    }

    onSubmitAnalyze({
      reference: referenceFile,
      performance: performanceFile,
      ref_start: nextRefStart,
      ref_end: nextRefEnd,
      ref_bar_start: nextRefBarStart,
      ref_bar_end: nextRefBarEnd,
      perf_start: pStart.value,
      perf_end: pEnd.value,
      use_subseq: useSubseq,
      beats_per_bar: beatsPerBar,
      bpm_override: bpmOverride,
      bar1_start_sec: bar1StartSec,
      exclude_ref_ranges: parsedExcludes.length > 0 ? parsedExcludes : undefined,
      auto_exclude_arrangement: autoExcludeArrangement,
    });
  };

  const combinedError = validationError ?? errorMessage;
  const barRangeHint = formatBarTimeHint(
    refBarStart,
    refBarEnd,
    barsPreview?.bars
  );
  const rStartHint = formatOptionalClockHint(refStart);
  const rEndHint = formatOptionalClockHint(refEnd);
  const pStartHint = formatOptionalClockHint(perfStart);
  const pEndHint = formatOptionalClockHint(perfEnd);

  return (
    <section
      className="panel upload-panel upload-drawer"
      aria-label="음원 업로드 및 분석 설정"
      hidden={!isOpen}
    >
      <div className="panel-header-row upload-drawer-head">
        <div>
          <h2 className="panel-title">새 합주 음원 분석</h2>
          <p className="panel-subtitle">
            기준 음원(원곡)과 밴드 합주 녹음(WAV/MP3)을 올리면 템포 흐름과 순수
            박자 편차를 분리해 분석합니다.
          </p>
        </div>
        <div className="upload-drawer-actions">
          {mode === "demo" && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                onLoadDemo();
                onClose();
              }}
            >
              샘플 예시 초기화
            </button>
          )}
          {hasApiResult && mode === "demo" && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                onModeChange("upload");
                onClose();
              }}
            >
              내 최근 분석 보기
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
          >
            닫기 ✕
          </button>
        </div>
      </div>

      {/* Keep form mounted via parent hidden so file inputs persist across toggles */}
      <form className="upload-form" onSubmit={handleSubmit}>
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
                setPreviewError(null);
                setBarsPreview(null);
                setBpmOverride(undefined);
                setBpmInput("");
                setBar1StartSec(undefined);
                setBar1StartInput("");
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

        {/* Issue #4: Reference Bar Structure Auto-Preview */}
        {referenceFile && (
          <div className="bars-preview-card" aria-live="polite">
            <div className="bars-preview-head">
              <div className="bars-preview-summary">
                <span className="pill pill-outline">원곡 마디 미리보기</span>
                {isPreviewLoading ? (
                  <span className="bars-preview-status">
                    <span className="spinner" aria-hidden="true" />
                    원곡 BPM·마디 구조 계산 중…
                  </span>
                ) : barsPreview ? (
                  <span>
                    감지됨:{" "}
                    <strong>{barsPreview.bpm_ref.toFixed(1)} BPM</strong> ·{" "}
                    <strong>
                      {TIME_SIGNATURE_OPTIONS.find(
                        (opt) => opt.beats === barsPreview.beats_per_bar
                      )?.label ?? `${barsPreview.beats_per_bar}박자`}
                    </strong>{" "}
                    · <strong>총 {barsPreview.bars.length}마디</strong>{" "}
                    <span className="inline-muted">
                      (길이 {formatClock(barsPreview.duration_sec, true)})
                    </span>
                  </span>
                ) : (
                  <span className="inline-muted">
                    박자표·BPM을 조정하면 마디 번호가 즉시 재계산됩니다.
                  </span>
                )}
              </div>
            </div>

            {previewError && (
              <div className="bars-preview-error" role="alert">
                {previewError}
              </div>
            )}

            <div className="bars-preview-controls">
              <div className="preview-control-group">
                <span className="preview-control-label">박자표</span>
                <div className="preview-btn-row" role="group" aria-label="박자표 선택">
                  {TIME_SIGNATURE_OPTIONS.map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      className={`preview-chip-btn ${
                        beatsPerBar === opt.beats ? "active" : ""
                      }`}
                      disabled={isLoading || isPreviewLoading}
                      onClick={() => setBeatsPerBar(opt.beats)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="preview-control-group">
                <span className="preview-control-label">BPM 보정</span>
                <div className="preview-btn-row">
                  <button
                    type="button"
                    className="preview-chip-btn"
                    disabled={isLoading || isPreviewLoading || !barsPreview}
                    onClick={() => applyBpmFactor(0.5)}
                  >
                    ×0.5
                  </button>
                  <button
                    type="button"
                    className="preview-chip-btn"
                    disabled={isLoading || isPreviewLoading || !barsPreview}
                    onClick={() => applyBpmFactor(2)}
                  >
                    ×2
                  </button>
                  <button
                    type="button"
                    className="preview-chip-btn"
                    disabled={
                      isLoading || isPreviewLoading || bpmOverride === undefined
                    }
                    onClick={() => {
                      setBpmOverride(undefined);
                      setBpmInput("");
                    }}
                  >
                    원래대로
                  </button>
                  <input
                    type="number"
                    min="20"
                    max="400"
                    step="0.1"
                    className="preview-inline-input"
                    aria-label="직접 BPM 입력"
                    placeholder="BPM"
                    value={bpmInput}
                    disabled={isLoading}
                    onChange={(e) => setBpmInput(e.target.value)}
                    onBlur={applyManualBpm}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        applyManualBpm();
                      }
                    }}
                  />
                </div>
              </div>

              <div className="preview-control-group">
                <span className="preview-control-label">
                  1마디 시작 시각 (분:초 또는 초)
                </span>
                <div className="preview-btn-row">
                  <input
                    type="text"
                    className="preview-inline-input preview-inline-input-wide"
                    aria-label="1마디 시작 시각"
                    placeholder="예: 0:08.5"
                    value={bar1StartInput}
                    disabled={isLoading}
                    onChange={(e) => setBar1StartInput(e.target.value)}
                    onBlur={applyBar1Start}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        applyBar1Start();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="preview-chip-btn"
                    disabled={isLoading || isPreviewLoading}
                    onClick={applyBar1Start}
                  >
                    적용
                  </button>
                  {bar1StartSec !== undefined && (
                    <button
                      type="button"
                      className="preview-chip-btn"
                      disabled={isLoading || isPreviewLoading}
                      onClick={() => {
                        setBar1StartInput("");
                        setBar1StartSec(undefined);
                      }}
                    >
                      초기화
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="range-section">
          <p className="range-guide">
            <strong>분석 구간 지정 (선택):</strong> 곡 전체 비교 시 비워두세요.
            후렴 등 특정 구간만 비교할 때는 원곡 <strong>마디 번호</strong> 또는{" "}
            <strong>분:초 / 초</strong>를 입력합니다.
          </p>
          <div className="range-grid">
            <div className="range-group">
              <div className="range-mode-header">
                <span className="field-label">기준 음원(원곡) 구간</span>
                <div
                  className="range-mode-toggle"
                  role="group"
                  aria-label="기준 음원 구간 입력 방식"
                >
                  <button
                    type="button"
                    className={`range-mode-btn ${
                      refRangeMode === "bars" ? "active" : ""
                    }`}
                    onClick={() => {
                      setValidationError(null);
                      setRefRangeMode("bars");
                    }}
                  >
                    마디 번호
                  </button>
                  <button
                    type="button"
                    className={`range-mode-btn ${
                      refRangeMode === "time" ? "active" : ""
                    }`}
                    onClick={() => {
                      setValidationError(null);
                      setRefRangeMode("time");
                    }}
                  >
                    분:초 / 초
                  </button>
                </div>
              </div>

              {refRangeMode === "bars" ? (
                <>
                  <div className="range-inputs">
                    <input
                      type="number"
                      min="1"
                      step="1"
                      aria-label="기준 음원 시작 마디"
                      placeholder="시작 마디 (예: 17)"
                      value={refBarStart}
                      disabled={isLoading}
                      onChange={(e) => {
                        setValidationError(null);
                        setRefBarStart(e.target.value);
                      }}
                    />
                    <span className="range-sep">~</span>
                    <input
                      type="number"
                      min="1"
                      step="1"
                      aria-label="기준 음원 끝 마디"
                      placeholder="끝 마디 (예: 32)"
                      value={refBarEnd}
                      disabled={isLoading}
                      onChange={(e) => {
                        setValidationError(null);
                        setRefBarEnd(e.target.value);
                      }}
                    />
                  </div>
                  {barRangeHint && (
                    <span className="clock-hint">
                      미리보기 환산: {barRangeHint}
                    </span>
                  )}
                </>
              ) : (
                <>
                  <div className="range-inputs">
                    <input
                      type="text"
                      aria-label="기준 음원 시작 시각 (분:초 또는 초)"
                      placeholder="시작 (예: 0:32 또는 32)"
                      value={refStart}
                      disabled={isLoading}
                      onChange={(e) => {
                        setValidationError(null);
                        setRefStart(e.target.value);
                      }}
                    />
                    <span className="range-sep">~</span>
                    <input
                      type="text"
                      aria-label="기준 음원 종료 시각 (분:초 또는 초)"
                      placeholder="종료 (예: 1:04.5)"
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
                </>
              )}
            </div>

            <div className="range-group">
              <div className="range-mode-header">
                <span className="field-label">합주 녹음 구간 (분:초 / 초)</span>
              </div>
              <div className="range-inputs">
                <input
                  type="text"
                  aria-label="합주 녹음 시작 시각 (분:초 또는 초)"
                  placeholder="시작 (예: 0:05 또는 5)"
                  value={perfStart}
                  disabled={isLoading}
                  onChange={(e) => {
                    setValidationError(null);
                    setPerfStart(e.target.value);
                  }}
                />
                <span className="range-sep">~</span>
                <input
                  type="text"
                  aria-label="합주 녹음 종료 시각 (분:초 또는 초)"
                  placeholder="종료 (예: 2:35)"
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

        {/* Issue #3: Multi-range exclude & arrangement diff options */}
        <div className="exclude-section">
          <div className="exclude-header-row">
            <div>
              <span className="field-label">
                중간 제외 구간 (원곡 기준 · 선택)
              </span>
              <span className="field-hint">
                {" "}
                — 간주 생략·반복 횟수 차이·멘트 등 비교에서 뺄 구간을 여러 개
                지정할 수 있습니다.
              </span>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={isLoading}
              onClick={() =>
                setExcludeDrafts((prev) => [...prev, newExcludeDraft()])
              }
            >
              + 제외 구간 추가
            </button>
          </div>

          {excludeDrafts.length > 0 && (
            <div className="exclude-list">
              {excludeDrafts.map((row, idx) => (
                <div key={row.id} className="exclude-row">
                  <input
                    type="text"
                    aria-label={`제외 구간 ${idx + 1} 시작 시각`}
                    placeholder="시작 (예: 0:30 또는 30)"
                    value={row.start}
                    disabled={isLoading}
                    onChange={(e) => {
                      setValidationError(null);
                      const val = e.target.value;
                      setExcludeDrafts((prev) =>
                        prev.map((item) =>
                          item.id === row.id ? { ...item, start: val } : item
                        )
                      );
                    }}
                  />
                  <span className="range-sep">~</span>
                  <input
                    type="text"
                    aria-label={`제외 구간 ${idx + 1} 종료 시각`}
                    placeholder="종료 (예: 0:45 또는 45)"
                    value={row.end}
                    disabled={isLoading}
                    onChange={(e) => {
                      setValidationError(null);
                      const val = e.target.value;
                      setExcludeDrafts((prev) =>
                        prev.map((item) =>
                          item.id === row.id ? { ...item, end: val } : item
                        )
                      );
                    }}
                  />
                  <button
                    type="button"
                    className="exclude-remove-btn"
                    disabled={isLoading}
                    onClick={() =>
                      setExcludeDrafts((prev) =>
                        prev.filter((item) => item.id !== row.id)
                      )
                    }
                  >
                    삭제
                  </button>
                </div>
              ))}
            </div>
          )}

          {barsPreview && barsPreview.bars.length > 0 && (
            <div className="exclude-bar-helper">
              <span>마디 번호로 빠른 추가:</span>
              <input
                type="number"
                min="1"
                max={barsPreview.bars.length}
                aria-label="제외 시작 마디"
                placeholder="시작 마디"
                value={excludeBarStart}
                disabled={isLoading}
                onChange={(e) => setExcludeBarStart(e.target.value)}
              />
              <span>~</span>
              <input
                type="number"
                min="1"
                max={barsPreview.bars.length}
                aria-label="제외 끝 마디"
                placeholder="끝 마디"
                value={excludeBarEnd}
                disabled={isLoading}
                onChange={(e) => setExcludeBarEnd(e.target.value)}
              />
              <button
                type="button"
                className="preview-chip-btn"
                disabled={isLoading}
                onClick={handleAddExcludeByBars}
              >
                마디 구간 제외 추가
              </button>
            </div>
          )}
        </div>

        <div className="form-footer-row">
          <div className="footer-checkbox-stack">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={useSubseq}
                disabled={isLoading}
                onChange={(e) => setUseSubseq(e.target.checked)}
              />
              <span>
                <strong>앞뒤 여분 · 카운트인 자동 정렬</strong> — 합주 카운트인뿐만
                아니라 원곡 앞뒤 여분(미디 인트로·페이드아웃)도 양방향으로 자동
                탐색합니다
              </span>
            </label>

            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={autoExcludeArrangement}
                disabled={isLoading}
                onChange={(e) => setAutoExcludeArrangement(e.target.checked)}
              />
              <span>
                <strong>편곡 차이 구간 자동 감지 및 계산 제외</strong> — 합주에서
                빠진 간주·추가된 솔로 등 편곡 차이 구간이 전체 평균 오차에 섞이지
                않게 제외합니다
              </span>
            </label>
          </div>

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
