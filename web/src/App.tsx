import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FeedbackPanel } from "./components/FeedbackPanel";
import { HistoryDrawer } from "./components/HistoryDrawer";
import { IntroStage } from "./components/IntroStage";
import { PracticeGuidePanel } from "./components/PracticeGuidePanel";
import { SectionList } from "./components/SectionList";
import { SummaryCards } from "./components/SummaryCards";
import { TakeComparisonPanel } from "./components/TakeComparisonPanel";
import { TempoChart } from "./components/TempoChart";
import { TimingChart } from "./components/TimingChart";
import { UploadPanel, type AppMode } from "./components/UploadPanel";
import {
  formatSec,
  getPaddedZoomRange,
  getSectionTimeRange,
  getTimelineBounds,
  sectionKey,
} from "./lib/analysis";
import { analyzeAudio } from "./lib/api";
import {
  createApiSession,
  createDemoSession,
  DEMO_SESSION_ID,
  loadHistorySessions,
  saveHistorySessions,
  type AnalysisSession,
} from "./lib/history";
import type { AnalyzeRequestPayload, SectionMetrics } from "./types/analyze";

type ViewStage = "intro" | "rolling" | "dashboard";
const ROLL_DURATION_MS = 1750;

export function App() {
  const [stage, setStage] = useState<ViewStage>("intro");
  const [sessions, setSessions] = useState<AnalysisSession[]>(() =>
    loadHistorySessions()
  );
  const [activeSessionId, setActiveSessionId] = useState<string>(
    () => sessions[0].id
  );
  const [mode, setMode] = useState<AppMode>("demo");
  const [selectedSection, setSelectedSection] = useState<SectionMetrics | null>(
    null
  );
  const [zoomRange, setZoomRange] = useState<[number, number] | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const rollTimerRef = useRef<number | null>(null);
  const uploadSectionRef = useRef<HTMLDivElement | null>(null);

  // Sync activeSessionId if sessions change unexpectedly
  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? sessions[0],
    [sessions, activeSessionId]
  );
  const result = activeSession.result;
  const hasApiResult = useMemo(
    () => sessions.some((s) => s.source === "api"),
    [sessions]
  );
  const showingApiResult = activeSession.source === "api";
  const fullBounds = useMemo(() => getTimelineBounds(result), [result]);

  useEffect(() => {
    saveHistorySessions(sessions);
  }, [sessions]);

  useEffect(() => {
    if (!isLoading) {
      setElapsedSec(0);
      return;
    }
    const startedAt = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 250);
    return () => window.clearInterval(id);
  }, [isLoading]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      if (rollTimerRef.current !== null) {
        window.clearTimeout(rollTimerRef.current);
      }
    };
  }, []);

  const handleEnterDashboard = useCallback(() => {
    if (stage !== "intro") return;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) {
      setStage("dashboard");
      return;
    }
    setStage("rolling");
    if (rollTimerRef.current !== null) {
      window.clearTimeout(rollTimerRef.current);
    }
    rollTimerRef.current = window.setTimeout(() => {
      setStage("dashboard");
      rollTimerRef.current = null;
    }, ROLL_DURATION_MS);
  }, [stage]);

  const handleReplayIntro = useCallback(() => {
    if (rollTimerRef.current !== null) {
      window.clearTimeout(rollTimerRef.current);
      rollTimerRef.current = null;
    }
    setStage("intro");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const handleResetZoom = useCallback(() => {
    setSelectedSection(null);
    setZoomRange(null);
  }, []);

  const ensureDemoSessionSelected = useCallback(() => {
    setSessions((prev) => {
      const existing = prev.find(
        (s) => s.id === DEMO_SESSION_ID || s.source === "demo"
      );
      if (existing) {
        setActiveSessionId(existing.id);
        return prev;
      }
      const freshDemo = createDemoSession();
      setActiveSessionId(freshDemo.id);
      return [freshDemo, ...prev];
    });
  }, []);

  const handleModeChange = useCallback(
    (nextMode: AppMode) => {
      setMode(nextMode);
      setErrorMessage(null);
      setSelectedSection(null);
      setZoomRange(null);

      if (nextMode === "demo") {
        ensureDemoSessionSelected();
      } else {
        const latestApi = sessions.find((s) => s.source === "api");
        if (latestApi) {
          setActiveSessionId(latestApi.id);
        }
      }
    },
    [ensureDemoSessionSelected, sessions]
  );

  const handleLoadDemo = useCallback(() => {
    setErrorMessage(null);
    setSelectedSection(null);
    setZoomRange(null);
    ensureDemoSessionSelected();
  }, [ensureDemoSessionSelected]);

  const handleSubmitAnalyze = useCallback(
    async (payload: AnalyzeRequestPayload) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setIsLoading(true);
      setErrorMessage(null);

      try {
        const nextResult = await analyzeAudio(
          payload,
          undefined,
          controller.signal
        );
        if (!controller.signal.aborted) {
          const newSession = createApiSession(nextResult);
          setSessions((prev) => [newSession, ...prev]);
          setActiveSessionId(newSession.id);
          setMode("upload");
          setSelectedSection(null);
          setZoomRange(null);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "분석 중 알 수 없는 오류가 발생했습니다."
        );
      } finally {
        if (abortControllerRef.current === controller) {
          setIsLoading(false);
        }
      }
    },
    []
  );

  const handleCancelAnalyze = useCallback(() => {
    abortControllerRef.current?.abort();
    setIsLoading(false);
  }, []);

  const handleSelectHistorySession = useCallback(
    (id: string) => {
      const target = sessions.find((s) => s.id === id);
      if (!target) return;
      setActiveSessionId(target.id);
      setMode(target.source === "api" ? "upload" : "demo");
      setErrorMessage(null);
      setSelectedSection(null);
      setZoomRange(null);
    },
    [sessions]
  );

  const handleRenameSession = useCallback((id: string, nextName: string) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === id ? { ...s, name: nextName } : s))
    );
  }, []);

  const handleDeleteSession = useCallback(
    (id: string) => {
      setSessions((prev) => {
        const remaining = prev.filter((s) => s.id !== id);
        if (remaining.length === 0) {
          const fallback = createDemoSession();
          setActiveSessionId(fallback.id);
          setMode("demo");
          return [fallback];
        }
        if (id === activeSessionId) {
          setActiveSessionId(remaining[0].id);
          setMode(remaining[0].source === "api" ? "upload" : "demo");
        }
        return remaining;
      });
      setSelectedSection(null);
      setZoomRange(null);
    },
    [activeSessionId]
  );

  const handleStartNewAnalysis = useCallback(() => {
    setMode("upload");
    setErrorMessage(null);
    uploadSectionRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  }, []);

  const handleSelectSection = useCallback(
    (section: SectionMetrics) => {
      if (
        selectedSection &&
        sectionKey(selectedSection) === sectionKey(section)
      ) {
        setSelectedSection(null);
        setZoomRange(null);
        return;
      }

      setSelectedSection(section);
      const rawRange = getSectionTimeRange(section, result.bars, result);
      if (rawRange) {
        setZoomRange(getPaddedZoomRange(rawRange, fullBounds));
      } else {
        setZoomRange(null);
      }
    },
    [selectedSection, result, fullBounds]
  );

  const handleChartXRangeChange = useCallback(
    (nextRange: [number, number] | null) => {
      setZoomRange(nextRange);
      setSelectedSection(null);
    },
    []
  );

  return (
    <div className="app-root">
      {stage !== "dashboard" && (
        <IntroStage
          isRolling={stage === "rolling"}
          onEnter={handleEnterDashboard}
        />
      )}

      {stage === "dashboard" && (
        <HistoryDrawer
          sessions={sessions}
          activeSessionId={activeSession.id}
          onSelectSession={handleSelectHistorySession}
          onRenameSession={handleRenameSession}
          onDeleteSession={handleDeleteSession}
          onStartNewAnalysis={handleStartNewAnalysis}
          onReplayIntro={handleReplayIntro}
        />
      )}

      {stage !== "intro" && (
        <div
          className={`app-shell ${
            stage === "rolling" ? "shell-entering" : "shell-ready"
          }`}
        >
          <header className="app-header">
            <div className="brand-block">
              <div className="brand-row">
                <h1 className="brand-title">BandSync AI</h1>
                <span
                  className={`pill ${showingApiResult ? "pill-ink" : "pill-outline"}`}
                >
                  {showingApiResult ? "내 합주 분석" : "샘플 예시"}
                </span>
                <span className="session-title-chip" title={activeSession.name}>
                  {activeSession.name}
                </span>
              </div>
              <p className="brand-subtitle">
                기준 음원(원곡) 대비 합주 녹음의 속도 변화(템포)와 박자
                흔들림(타이밍)을 나누어 보여주는 참고 대시보드
              </p>
            </div>

            <div className="meta-strip" aria-label="현재 분석 파일 정보">
              <div className="meta-item">
                <span className="meta-k">기준 음원 (원곡)</span>
                <span className="meta-v" title={result.meta.ref.filename}>
                  {result.meta.ref.filename}
                </span>
              </div>
              <div className="meta-item">
                <span className="meta-k">합주 녹음</span>
                <span className="meta-v" title={result.meta.perf.filename}>
                  {result.meta.perf.filename}
                </span>
              </div>
              <div className="meta-item">
                <span className="meta-k">기준 BPM</span>
                <span className="meta-v">
                  {result.meta.bpm_ref.toFixed(1)} BPM
                </span>
              </div>
              <div className="meta-item">
                <span className="meta-k">분석 구간 (원본 기준)</span>
                <span className="meta-v">
                  {formatSec(result.meta.ref.range[0])} ~{" "}
                  {formatSec(result.meta.ref.range[1])}
                </span>
              </div>
            </div>
          </header>

          <main className="app-main">
            <div ref={uploadSectionRef}>
              <UploadPanel
                mode={mode}
                hasApiResult={hasApiResult}
                onModeChange={handleModeChange}
                onLoadDemo={handleLoadDemo}
                onSubmitAnalyze={handleSubmitAnalyze}
                onCancelAnalyze={handleCancelAnalyze}
                isLoading={isLoading}
                elapsedSec={elapsedSec}
                errorMessage={errorMessage}
              />
            </div>

            <SummaryCards result={result} />

            <div className="zoom-bar" role="status" aria-live="polite">
              <div className="zoom-bar-info">
                <span className="zoom-dot" data-active={zoomRange !== null} />
                {selectedSection ? (
                  <span>
                    <strong>
                      {selectedSection.bar_start}–{selectedSection.bar_end}마디
                    </strong>{" "}
                    선택됨 — 두 그래프가 동기 확대되었습니다
                    {zoomRange
                      ? ` (${formatSec(zoomRange[0])} ~ ${formatSec(zoomRange[1])})`
                      : ""}
                  </span>
                ) : zoomRange ? (
                  <span>
                    사용자 지정 구간 동기 확대 중 ({formatSec(zoomRange[0])} ~{" "}
                    {formatSec(zoomRange[1])})
                  </span>
                ) : (
                  <span>
                    전체 타임라인 표시 중 ({formatSec(fullBounds[0])} ~{" "}
                    {formatSec(fullBounds[1])}) — 그래프 가로 드래그 또는 문제
                    구간 클릭 시 두 그래프가 함께 확대됩니다 (더블클릭 시 초기화).
                  </span>
                )}
              </div>
              {zoomRange !== null && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={handleResetZoom}
                >
                  전체 구간 보기 (줌 초기화)
                </button>
              )}
            </div>

            <div className="workspace-grid">
              <div className="charts-column">
                <TempoChart
                  result={result}
                  xRange={zoomRange}
                  selectedSection={selectedSection}
                  onXRangeChange={handleChartXRangeChange}
                />
                <TimingChart
                  result={result}
                  xRange={zoomRange}
                  selectedSection={selectedSection}
                  onXRangeChange={handleChartXRangeChange}
                />
              </div>

              <aside className="sections-column">
                <SectionList
                  result={result}
                  selectedSection={selectedSection}
                  onSelectSection={handleSelectSection}
                />
              </aside>
            </div>

            <FeedbackPanel sessionId={activeSession.id} result={result} />

            <PracticeGuidePanel
              result={result}
              selectedSection={selectedSection}
              onSelectSection={handleSelectSection}
            />

            <TakeComparisonPanel
              sessions={sessions}
              activeSessionId={activeSession.id}
              onSelectSession={handleSelectHistorySession}
            />
          </main>

          <footer className="app-footer">
            <span>
              BandSync AI v{result.meta.version} · 좌측 LP 가장자리에 마우스를
              올리면 분석 기록을 확인·관리할 수 있습니다 · 측정값은 악기별
              분리가 아닌 전체 믹스의 기준 음원(원곡) 대비 참고 지표입니다.
            </span>
          </footer>
        </div>
      )}
    </div>
  );
}
export default App;
