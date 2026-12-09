import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Upload,
  ZoomIn,
} from "lucide-react";
import { ArrangementNotice } from "./components/ArrangementNotice";
import AudioComparePlayer, { type PlaySeekRequest } from "./components/AudioComparePlayer";
import { DetailStats } from "./components/DetailStats";
import { FeedbackPanel } from "./components/FeedbackPanel";
import { HistoryDrawer } from "./components/HistoryDrawer";
import { IntroStage } from "./components/IntroStage";
import { ReadingGuide } from "./components/ReadingGuide";
import { SectionList } from "./components/SectionList";
import { SongMap } from "./components/SongMap";
import { SummaryCards } from "./components/SummaryCards";
import { TakeComparisonPanel } from "./components/TakeComparisonPanel";
import { TempoChart } from "./components/TempoChart";
import { ThemeToggle } from "./components/ThemeToggle";
import { TimelineInspector } from "./components/TimelineInspector";
import { TimingChart } from "./components/TimingChart";
import { UploadPanel, type AppMode } from "./components/UploadPanel";
import { BentoShowcase } from "./stageshow/BentoShowcase";
import { HeroSyncDemo } from "./stageshow/HeroSyncDemo";
import { ReadingGuideDemo } from "./stageshow/ReadingGuideDemo";
import {
  formatBarRange,
  formatClock,
  getPaddedZoomRange,
  getSectionTimeRange,
  getThresholds,
  getTimelineBounds,
  hasProblemFlag,
  sectionKey,
} from "./lib/analysis";
import { analyzeAudio } from "./lib/api";
import { buildPracticeGuides } from "./lib/practice";
import { useXAxisUnit } from "./lib/axisUnit";
import {
  effectiveGroupBars,
  useSectionGroupBars,
  withGroupedSections,
} from "./lib/sectionGrouping";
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
type InsightTab = "details" | "feedback" | "takes";
// #10: the LP landing is shown on the first visit only; later visits open the dashboard
const INTRO_SEEN_KEY = "bandsync.introSeen.v1";

function hasSeenIntro(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(INTRO_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function markIntroSeen() {
  try {
    window.localStorage.setItem(INTRO_SEEN_KEY, "1");
  } catch {
    // storage unavailable: the landing simply shows again next time
  }
}
const ROLL_DURATION_MS = 1750;

function getCaptureMode(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("capture");
}

function CaptureView({ target }: { target: string }) {
  return (
    <div className="capture-canvas" data-capture={target}>
      {target === "hero" && <HeroSyncDemo />}
      {target === "bento" && (
        <div className="capture-bento-wrap">
          <BentoShowcase />
        </div>
      )}
      {target === "guide" && <ReadingGuideDemo />}
    </div>
  );
}

export function App() {
  const captureMode = useMemo(() => getCaptureMode(), []);
  const [stage, setStage] = useState<ViewStage>(() =>
    captureMode === "dashboard" || hasSeenIntro() ? "dashboard" : "intro"
  );
  const [sessions, setSessions] = useState<AnalysisSession[]>(() =>
    loadHistorySessions()
  );
  const [activeSessionId, setActiveSessionId] = useState<string>(
    () => sessions[0].id
  );
  const [mode, setMode] = useState<AppMode>("demo");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [xUnit, setXUnit] = useXAxisUnit();
  const [groupBars, setGroupBars] = useSectionGroupBars();
  const [insightTab, setInsightTab] = useState<InsightTab>("details");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [selectedSection, setSelectedSection] = useState<SectionMetrics | null>(
    null
  );
  const [zoomRange, setZoomRange] = useState<[number, number] | null>(null);
  const [scrubX, setScrubX] = useState<number | null>(null);

  // #5 비교 플레이어: 업로드한 음원(브라우저 안 Object URL)을 세션별로 보관
  const [audioBySession, setAudioBySession] = useState<
    Record<string, { ref: string; perf: string }>
  >({});
  const audioBySessionRef = useRef(audioBySession);
  audioBySessionRef.current = audioBySession;
  const [playerOpen, setPlayerOpen] = useState(false);
  const [seekRequest, setSeekRequest] = useState<PlaySeekRequest | null>(null);
  const [playheadX, setPlayheadX] = useState<number | null>(null);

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
  // #5: 플레이어가 떠 있는 세션에서만 재생 위치 세로선 표시
  const activePlayheadX =
    playerOpen && audioBySession[activeSession.id] ? playheadX : null;

  // #8: sections are shown in non-overlapping groups of `groupBars` bars (frontend re-aggregation)
  const result = useMemo(
    () => withGroupedSections(activeSession.result, groupBars),
    [activeSession.result, groupBars]
  );
  const totalBars = result.bars.length;
  const appliedGroupBars = effectiveGroupBars(groupBars, totalBars);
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
    markIntroSeen();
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
    setScrubX(null);
  }, []);

  const handleEnterSectionZoom = useCallback(() => {
    const targetSec =
      result.sections.find(hasProblemFlag) ?? result.sections[0];
    if (targetSec) {
      const rawRange = getSectionTimeRange(targetSec, result.bars, result);
      if (rawRange) {
        setSelectedSection(targetSec);
        setZoomRange(getPaddedZoomRange(rawRange, fullBounds));
        return;
      }
    }
    const span = fullBounds[1] - fullBounds[0];
    const windowSpan = Math.min(Math.max(span * 0.4, 4), span);
    setSelectedSection(null);
    setZoomRange([fullBounds[0], fullBounds[0] + windowSpan]);
  }, [result, fullBounds]);

  const handleShiftZoom = useCallback(
    (direction: -1 | 1) => {
      if (!zoomRange) return;
      const [z0, z1] = zoomRange;
      const span = z1 - z0;
      const [b0, b1] = fullBounds;
      const step = Math.max(span * 0.5, 0.5) * direction;
      let next0 = z0 + step;
      let next1 = z1 + step;
      if (next0 < b0) {
        next0 = b0;
        next1 = Math.min(b1, b0 + span);
      }
      if (next1 > b1) {
        next1 = b1;
        next0 = Math.max(b0, b1 - span);
      }
      setSelectedSection(null);
      setZoomRange([next0, next1]);
    },
    [zoomRange, fullBounds]
  );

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
        setUploadOpen(false);
      } else {
        const latestApi = sessions.find((s) => s.source === "api");
        if (latestApi) {
          setActiveSessionId(latestApi.id);
        } else {
          setUploadOpen(true);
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
          setAudioBySession((prev) => ({
            ...prev,
            [newSession.id]: {
              ref: URL.createObjectURL(payload.reference),
              perf: URL.createObjectURL(payload.performance),
            },
          }));
          setPlayerOpen(true);
          setSeekRequest(null);
          setPlayheadX(null);
          setSessions((prev) => [newSession, ...prev]);
          setActiveSessionId(newSession.id);
          setMode("upload");
          setUploadOpen(false);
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
      const audio = audioBySessionRef.current[id];
      if (audio) {
        URL.revokeObjectURL(audio.ref);
        URL.revokeObjectURL(audio.perf);
        setAudioBySession((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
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
    setUploadOpen(true);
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
      if (audioBySessionRef.current[activeSession.id]) {
        setSeekRequest({
          barStart: section.bar_start,
          barEnd: section.bar_end,
          nonce: Date.now(),
        });
        setPlayerOpen(true);
      }
      const rawRange = getSectionTimeRange(section, result.bars, result);
      if (rawRange) {
        setZoomRange(getPaddedZoomRange(rawRange, fullBounds));
      } else {
        setZoomRange(null);
      }
    },
    [selectedSection, result, fullBounds, activeSession.id]
  );

  const handleChartXRangeChange = useCallback(
    (nextRange: [number, number] | null) => {
      setZoomRange(nextRange);
      setSelectedSection(null);
    },
    []
  );

  const handleGroupBarsChange = useCallback(
    (bars: number) => {
      setGroupBars(bars);
      // old group boundaries no longer exist: drop the selection but keep the zoom
      setSelectedSection(null);
    },
    [setGroupBars]
  );

  const thresholds = useMemo(() => getThresholds(result), [result]);
  /** Analysis-relative seconds → original-file m:ss (#10: no raw seconds in the UI). */
  const clockAt = useCallback(
    (t: number) => formatClock(result.meta.ref.range[0] + t),
    [result.meta.ref.range]
  );

  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const handleFocusTopSection = useCallback(() => {
    const top = buildPracticeGuides(result)[0]?.section;
    if (!top) return;
    setSelectedSection(top);
    const rawRange = getSectionTimeRange(top, result.bars, result);
    setZoomRange(rawRange ? getPaddedZoomRange(rawRange, fullBounds) : null);
    workspaceRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [result, fullBounds]);

  if (captureMode && captureMode !== "dashboard") {
    return <CaptureView target={captureMode} />;
  }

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
          {/* Unified Studio Topbar (mirroring HeroSyncDemo chrome) */}
          <header className="studio-topbar">
            <div className="studio-topbar-left">
              <div className="studio-brand">
                <span className="studio-vinyl-dot" aria-hidden="true" />
                <h1 className="brand-title">BandSync AI</h1>
              </div>

              <span className="studio-divider" aria-hidden="true" />

              <div className="studio-file-strip" aria-label="현재 분석 파일 정보">
                <span
                  className="studio-file-name"
                  title={`${result.meta.ref.filename} vs ${result.meta.perf.filename}`}
                >
                  {result.meta.perf.filename}
                </span>
                <span className="studio-meta-pill">
                  {result.meta.bpm_ref.toFixed(1)} BPM
                </span>
                <span className="studio-meta-pill studio-meta-pill--muted">
                  {formatClock(result.meta.ref.range[0])} ~{" "}
                  {formatClock(result.meta.ref.range[1])}
                </span>
                <span
                  className={`pill ${showingApiResult ? "pill-ink" : "pill-outline"}`}
                >
                  {showingApiResult ? "내 합주" : "샘플 예시"}
                </span>
              </div>
            </div>

            <div className="studio-topbar-right">
              <ThemeToggle />

              <div className="mode-toggle" role="tablist" aria-label="분석 모드">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "demo"}
                  className={`mode-btn ${mode === "demo" ? "active" : ""}`}
                  onClick={() => handleModeChange("demo")}
                >
                  예시 결과
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "upload"}
                  className={`mode-btn ${mode === "upload" ? "active" : ""}`}
                  onClick={() => handleModeChange("upload")}
                >
                  내 합주{hasApiResult ? " ✓" : ""}
                </button>
              </div>

              <button
                type="button"
                className={`btn ${uploadOpen ? "btn-secondary" : "btn-primary"} studio-upload-btn`}
                onClick={() => setUploadOpen((prev) => !prev)}
                aria-expanded={uploadOpen}
              >
                <Upload
                  size={15}
                  strokeWidth={1.8}
                  absoluteStrokeWidth
                  aria-hidden="true"
                />
                {uploadOpen ? "업로드 닫기" : "음원 업로드"}
              </button>
            </div>
          </header>

          <main className="app-main">
            {/* Collapsible Upload Drawer (hidden until toggled or needed) */}
            <div ref={uploadSectionRef}>
              <UploadPanel
                isOpen={uploadOpen}
                onClose={() => setUploadOpen(false)}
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

            {/* 2 + 3 Editorial Diagnosis Summary */}
            {/* #10 ① 한 줄 결론 → ② 곡 지도 → ③ 그래프·문제 구간 → ④ 자세히 보기 */}
            <SummaryCards
              result={result}
              groupBars={appliedGroupBars}
              onFocusSection={handleFocusTopSection}
            />

            <ArrangementNotice result={result} />

            <SongMap
              result={result}
              selectedSection={selectedSection}
              onSelectSection={handleSelectSection}
              groupBars={appliedGroupBars}
              storedGroupBars={groupBars}
              onGroupBarsChange={handleGroupBarsChange}
            />

            {/* Unified Workspace Toolbar (Zoom Status + Reading Guide Toggle) */}
            <div
              ref={workspaceRef}
              className="workspace-toolbar"
              role="status"
              aria-live="polite"
            >
              <div className="zoom-bar-info">
                <span className="zoom-dot" data-active={zoomRange !== null} />
                {selectedSection ? (
                  <span>
                    <strong>
                      {formatBarRange(selectedSection.bar_start, selectedSection.bar_end)}
                    </strong>{" "}
                    선택됨 — 그래프를 좌우로 드래그해 다른 구간으로 이동할 수
                    있습니다
                    {zoomRange
                      ? ` (${clockAt(zoomRange[0])} ~ ${clockAt(zoomRange[1])})`
                      : ""}
                  </span>
                ) : zoomRange ? (
                  <span>
                    구간 이동 탐색 중 ({clockAt(zoomRange[0])} ~{" "}
                    {clockAt(zoomRange[1])}) · 그래프 위를 드래그해 좌우로
                    왔다갔다 하세요
                  </span>
                ) : (
                  <span>
                    전체 타임라인 (
                    {result.bars.length > 0
                      ? `${formatBarRange(result.bars[0].bar, result.bars[result.bars.length - 1].bar)} · `
                      : ""}
                    {clockAt(fullBounds[0])} ~ {clockAt(fullBounds[1])}) · 그래프를 드래그해 구간
                    수치를 훑어보거나 문제 구간을 클릭해 확대하세요
                  </span>
                )}
              </div>

              <div className="workspace-toolbar-actions">
                <div
                  className="filter-toggle axis-unit-toggle"
                  role="group"
                  aria-label="그래프 가로축 단위"
                  title="두 그래프의 가로축 단위를 함께 바꿉니다"
                >
                  <span className="axis-unit-label" aria-hidden="true">
                    가로축
                  </span>
                  <button
                    type="button"
                    className={`filter-btn ${xUnit === "bar" ? "active" : ""}`}
                    aria-pressed={xUnit === "bar"}
                    onClick={() => setXUnit("bar")}
                  >
                    마디
                  </button>
                  <button
                    type="button"
                    className={`filter-btn ${xUnit === "time" ? "active" : ""}`}
                    aria-pressed={xUnit === "time"}
                    onClick={() => setXUnit("time")}
                  >
                    시간
                  </button>
                </div>
                {zoomRange !== null ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleShiftZoom(-1)}
                      disabled={zoomRange[0] <= fullBounds[0] + 0.05}
                      title="이전 구간으로 이동"
                    >
                      <ChevronLeft
                        size={15}
                        strokeWidth={1.8}
                        absoluteStrokeWidth
                        aria-hidden="true"
                      />
                      이전
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => handleShiftZoom(1)}
                      disabled={zoomRange[1] >= fullBounds[1] - 0.05}
                      title="다음 구간으로 이동"
                    >
                      다음
                      <ChevronRight
                        size={15}
                        strokeWidth={1.8}
                        absoluteStrokeWidth
                        aria-hidden="true"
                      />
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleResetZoom}
                    >
                      전체 구간 보기
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={handleEnterSectionZoom}
                    title="구간 단위로 확대해 좌우 드래그로 이동합니다"
                  >
                    <ZoomIn
                      size={15}
                      strokeWidth={1.8}
                      absoluteStrokeWidth
                      aria-hidden="true"
                    />
                    구간 확대 탐색
                  </button>
                )}
                <button
                  type="button"
                  className={`btn btn-secondary btn-sm guide-pill-btn ${
                    guideOpen ? "is-active" : ""
                  }`}
                  onClick={() => setGuideOpen((prev) => !prev)}
                  aria-expanded={guideOpen}
                >
                  <BookOpen
                    size={15}
                    strokeWidth={1.8}
                    absoluteStrokeWidth
                    aria-hidden="true"
                  />
                  {guideOpen ? "가이드 접기" : "10초 지표 가이드"}
                </button>
              </div>
            </div>

            <ReadingGuide
              bpmRef={result.meta.bpm_ref}
              flagDeltaMs={thresholds.flagDeltaMs}
              flagTempoPct={thresholds.flagTempoPct}
              minCoverage={thresholds.minCoverage}
              expanded={guideOpen}
              onClose={() => setGuideOpen(false)}
            />

            {/* Main Studio Workspace: Stacked Charts + Problem Sections */}
            <div className="workspace-grid">
              <div className="charts-column">
                <TempoChart
                  result={result}
                  xUnit={xUnit}
                  xRange={zoomRange}
                  selectedSection={selectedSection}
                  onXRangeChange={handleChartXRangeChange}
                  scrubX={scrubX ?? activePlayheadX}
                  onScrubXChange={setScrubX}
                />
                <TimelineInspector result={result} scrubX={scrubX ?? activePlayheadX} />
                <TimingChart
                  result={result}
                  xUnit={xUnit}
                  xRange={zoomRange}
                  selectedSection={selectedSection}
                  onXRangeChange={handleChartXRangeChange}
                  scrubX={scrubX ?? activePlayheadX}
                  onScrubXChange={setScrubX}
                />
              </div>

              <aside className="sections-column">
                <SectionList
                  result={result}
                  groupBars={appliedGroupBars}
                  selectedSection={selectedSection}
                  onSelectSection={handleSelectSection}
                />
              </aside>
            </div>

            {/* #10 ④ 자세히 보기 (기본 접힘) */}
            <div className={`details-dock ${detailsOpen ? "is-open" : ""}`}>
              <button
                type="button"
                className="details-toggle"
                aria-expanded={detailsOpen}
                aria-controls="details-body"
                onClick={() => setDetailsOpen((prev) => !prev)}
              >
                <span>
                  <span className="details-toggle-title">
                    {detailsOpen ? "자세히 보기 접기" : "자세히 보기"}
                  </span>
                  <span className="details-toggle-sub">
                    구간별 상세 수치 · 곡 전체 수치 · AI 참고 피드백 · 반복 테이크 비교
                  </span>
                </span>
                <ChevronDown
                  className="details-chevron"
                  size={18}
                  strokeWidth={1.8}
                  absoluteStrokeWidth
                  aria-hidden="true"
                />
              </button>

              <section
                id="details-body"
                className="insights-dock"
                aria-label="상세 분석 도구"
                hidden={!detailsOpen}
              >
                <div
                  className="insights-tabbar"
                  role="tablist"
                  aria-label="상세 분석 탭"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={insightTab === "details"}
                    className={`insights-tab ${
                      insightTab === "details" ? "active" : ""
                    }`}
                    onClick={() => setInsightTab("details")}
                  >
                    상세 수치
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={insightTab === "feedback"}
                    className={`insights-tab ${
                      insightTab === "feedback" ? "active" : ""
                    }`}
                    onClick={() => setInsightTab("feedback")}
                  >
                    AI 참고 피드백
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={insightTab === "takes"}
                    className={`insights-tab ${
                      insightTab === "takes" ? "active" : ""
                    }`}
                    onClick={() => setInsightTab("takes")}
                  >
                    반복 테이크 비교
                    <span className="insights-tab-badge">{sessions.length}</span>
                  </button>
                </div>

                <div className="insights-body">
                  {insightTab === "details" && (
                    <DetailStats
                      result={result}
                      selectedSection={selectedSection}
                      onSelectSection={handleSelectSection}
                    />
                  )}
                  <div hidden={insightTab !== "feedback"}>
                    <FeedbackPanel sessionId={activeSession.id} result={result} />
                  </div>
                  {insightTab === "takes" && (
                    <TakeComparisonPanel
                      sessions={sessions}
                      activeSessionId={activeSession.id}
                      onSelectSession={handleSelectHistorySession}
                    />
                  )}
                </div>
              </section>
            </div>
          </main>

          {playerOpen && audioBySession[activeSession.id] && (
            <AudioComparePlayer
              result={result}
              refUrl={audioBySession[activeSession.id].ref}
              perfUrl={audioBySession[activeSession.id].perf}
              seekRequest={seekRequest}
              onPositionChange={setPlayheadX}
              onClose={() => {
                setPlayerOpen(false);
                setPlayheadX(null);
              }}
            />
          )}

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
