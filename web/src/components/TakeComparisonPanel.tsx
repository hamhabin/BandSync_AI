import { useEffect, useMemo, useRef, useState } from "react";
import Plotly from "plotly.js-basic-dist-min";
import type { Config, Data, Layout } from "plotly.js";
import {
  formatMs,
  formatPct,
  getPerfBpm,
  getThresholds,
} from "../lib/analysis";
import { getChartPalette } from "../lib/chartTheme";
import type { AnalysisSession } from "../lib/history";
import { useTheme } from "../lib/theme";
import type { AnalyzeResult } from "../types/analyze";

interface TakeComparisonPanelProps {
  sessions: AnalysisSession[];
  activeSessionId: string;
  onSelectSession: (id: string) => void;
}

interface CompareItem {
  id: string;
  label: string;
  isPreview: boolean;
  result: AnalyzeResult;
}

function SimplePlotlyBar({
  data,
  layout,
}: {
  data: Data[];
  layout: Partial<Layout>;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const mergedConfig: Partial<Config> = {
      responsive: true,
      displaylogo: false,
      displayModeBar: false,
    };

    void Plotly.react(el, data, layout, mergedConfig);
  }, [data, layout]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (el.offsetWidth > 0) {
        void Plotly.Plots.resize(el);
      }
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      Plotly.purge(el);
    };
  }, []);

  return <div ref={containerRef} className="take-chart-canvas" />;
}

/** Build read-only 3-take preview items derived from an existing result for UI preview. */
function buildPreviewTakes(base: AnalyzeResult): CompareItem[] {
  const maeBase = base.summary.mae_ms ?? 24.0;
  const rmseBase = base.summary.rmse_ms ?? 32.0;
  const sdBase = base.summary.sd_ms ?? 26.0;
  const tempoBase = base.summary.tempo_dev_pct ?? -4.8;
  const covBase = base.summary.coverage;

  const makeScaled = (
    maeMul: number,
    rmseMul: number,
    sdMul: number,
    tempoMul: number,
    covDelta: number,
    perfName: string
  ): AnalyzeResult => ({
    ...base,
    meta: {
      ...base.meta,
      perf: { ...base.meta.perf, filename: perfName },
    },
    summary: {
      ...base.summary,
      mae_ms: Number((maeBase * maeMul).toFixed(1)),
      rmse_ms: Number((rmseBase * rmseMul).toFixed(1)),
      sd_ms: Number((sdBase * sdMul).toFixed(1)),
      tempo_dev_pct: Number((tempoBase * tempoMul).toFixed(2)),
      coverage: Math.min(1, Math.max(0, Number((covBase + covDelta).toFixed(3)))),
    },
  });

  return [
    {
      id: "preview-take-1",
      label: "예시 Take 1 (초반 합주)",
      isPreview: true,
      result: makeScaled(1.35, 1.3, 1.28, 1.25, -0.05, "preview_take1.wav"),
    },
    {
      id: "preview-take-2",
      label: "예시 Take 2 (중간 점검)",
      isPreview: true,
      result: makeScaled(1.0, 1.0, 1.0, 1.0, 0.0, "preview_take2.wav"),
    },
    {
      id: "preview-take-3",
      label: "예시 Take 3 (속도 보정 후)",
      isPreview: true,
      result: makeScaled(0.72, 0.74, 0.76, 0.45, 0.04, "preview_take3.wav"),
    },
  ];
}

function shortLabel(name: string): string {
  return name.length > 18 ? `${name.slice(0, 16)}…` : name;
}

export function TakeComparisonPanel({
  sessions,
  activeSessionId,
  onSelectSession,
}: TakeComparisonPanelProps) {
  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? sessions[0],
    [sessions, activeSessionId]
  );

  // Distinct reference filenames across stored sessions
  const refOptions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sessions) {
      const refName = s.result.meta.ref.filename;
      counts.set(refName, (counts.get(refName) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([filename, count]) => ({
      filename,
      count,
    }));
  }, [sessions]);

  const [selectedRef, setSelectedRef] = useState<string>(
    () => activeSession.result.meta.ref.filename
  );
  const [excludedIds, setExcludedIds] = useState<Record<string, boolean>>({});
  const [showPreview, setShowPreview] = useState(false);

  // Follow activeSession reference filename when user switches to a different song
  useEffect(() => {
    setSelectedRef(activeSession.result.meta.ref.filename);
    setShowPreview(false);
    setExcludedIds({});
  }, [activeSession.result.meta.ref.filename]);

  // Guard against deleted reference tracks remaining in selectedRef ([B1])
  const effectiveRef = useMemo(
    () =>
      refOptions.some((o) => o.filename === selectedRef)
        ? selectedRef
        : activeSession.result.meta.ref.filename,
    [refOptions, selectedRef, activeSession.result.meta.ref.filename]
  );

  // Takes for the chosen reference track, ordered oldest -> newest (Take 1 -> Take N)
  const matchingSessions = useMemo(() => {
    const filtered = sessions.filter(
      (s) => s.result.meta.ref.filename === effectiveRef
    );
    return [...filtered].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [sessions, effectiveRef]);

  // Unified base result for both preview generation and threshold lines ([B1])
  const refBaseResult = matchingSessions[0]?.result ?? activeSession.result;
  const hasMultipleRealTakes = matchingSessions.length >= 2;
  const usingPreview = !hasMultipleRealTakes && showPreview;

  const allItems: CompareItem[] = useMemo(() => {
    if (usingPreview) {
      return buildPreviewTakes(refBaseResult);
    }
    return matchingSessions.map((s) => ({
      id: s.id,
      label: s.name,
      isPreview: false,
      result: s.result,
    }));
  }, [usingPreview, refBaseResult, matchingSessions]);

  // Never allow checkbox exclusion to collapse below 2 visible takes ([B1])
  const visibleItems = useMemo(() => {
    if (allItems.length <= 2) {
      return allItems;
    }
    const filtered = allItems.filter((item) => !excludedIds[item.id]);
    return filtered.length >= 2 ? filtered : allItems;
  }, [allItems, excludedIds]);

  const handleSelectRef = (nextRef: string) => {
    setSelectedRef(nextRef);
    setExcludedIds({});
    setShowPreview(false);
  };

  const toggleItem = (id: string) => {
    setExcludedIds((prev) => {
      const isExcluded = Boolean(prev[id]);
      if (!isExcluded && visibleItems.length <= 2) {
        return prev;
      }
      return { ...prev, [id]: !isExcluded };
    });
  };

  const firstItem = visibleItems[0];
  const lastItem = visibleItems[visibleItems.length - 1];
  const deltaSummary = useMemo(() => {
    if (visibleItems.length < 2 || !firstItem || !lastItem) return null;
    const mae0 = firstItem.result.summary.mae_ms;
    const mae1 = lastItem.result.summary.mae_ms;
    const t0 = firstItem.result.summary.tempo_dev_pct;
    const t1 = lastItem.result.summary.tempo_dev_pct;
    return {
      maeDiff: mae0 !== null && mae1 !== null ? mae1 - mae0 : null,
      tempoAbsDiff:
        t0 !== null && t1 !== null ? Math.abs(t1) - Math.abs(t0) : null,
    };
  }, [visibleItems, firstItem, lastItem]);

  const { flagDeltaMs, flagTempoPct } = useMemo(
    () => getThresholds(refBaseResult),
    [refBaseResult]
  );

  // Unique categorical X-axis labels with take prefix so identical prefixes never collide ([B1])
  const xLabels = useMemo(
    () => visibleItems.map((it, idx) => `T${idx + 1} · ${shortLabel(it.label)}`),
    [visibleItems]
  );
  const fullNames = useMemo(
    () => visibleItems.map((it) => it.label),
    [visibleItems]
  );

  const { theme } = useTheme();
  const palette = useMemo(() => getChartPalette(theme), [theme]);

  const timingBarData: Data[] = useMemo(
    () => [
      {
        type: "bar",
        name: "평균 박자 어긋남 (MAE)",
        x: xLabels,
        y: visibleItems.map((it) => it.result.summary.mae_ms),
        customdata: fullNames,
        hovertemplate: "%{customdata}<br>MAE: %{y:.1f} ms<extra></extra>",
        marker: { color: palette.ink },
      },
      {
        type: "bar",
        name: "흔들림 폭 (SD)",
        x: xLabels,
        y: visibleItems.map((it) => it.result.summary.sd_ms),
        customdata: fullNames,
        hovertemplate: "%{customdata}<br>SD: %{y:.1f} ms<extra></extra>",
        marker: { color: palette.sdBar },
      },
    ],
    [visibleItems, xLabels, fullNames, palette]
  );

  const timingBarLayout: Partial<Layout> = useMemo(() => {
    const finiteVals = visibleItems
      .flatMap((it) => [it.result.summary.mae_ms, it.result.summary.sd_ms])
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const maxY = Math.max(flagDeltaMs * 1.15, ...finiteVals);
    return {
      title: {
        text: "테이크별 박자 편차 비교 (ms · 낮을수록 기준에 가까움)",
        font: { size: 13, color: palette.text },
      },
      barmode: "group",
      height: 290,
      margin: { t: 44, r: 16, b: 56, l: 52 },
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: palette.plotBg,
      font: { family: "BusanDandiGothic, sans-serif", size: 12, color: palette.text },
      hoverlabel: {
        bgcolor: palette.hoverBg,
        bordercolor: palette.hoverBorder,
        align: "left",
        font: {
          color: palette.hoverText,
          size: 13,
          family: "'BusanDandiGothic', sans-serif",
        },
      },
      yaxis: {
        title: { text: "ms" },
        range: [0, Math.ceil(maxY * 1.15)],
        gridcolor: palette.grid,
        fixedrange: true,
      },
      xaxis: { fixedrange: true },
      legend: { orientation: "h", y: -0.26, x: 0 },
      shapes: [
        {
          type: "line",
          xref: "paper",
          x0: 0,
          x1: 1,
          y0: flagDeltaMs,
          y1: flagDeltaMs,
          line: { color: palette.red, width: 1.5, dash: "dot" },
        },
      ],
    };
  }, [visibleItems, flagDeltaMs, palette]);

  const tempoBarData: Data[] = useMemo(() => {
    const vals = visibleItems.map((it) => it.result.summary.tempo_dev_pct);
    return [
      {
        type: "bar",
        name: "전체 속도 차이 (%)",
        x: xLabels,
        y: vals,
        customdata: fullNames,
        marker: {
          color: vals.map((v) =>
            v !== null && Math.abs(v) > flagTempoPct
              ? palette.amber
              : palette.ink
          ),
        },
        hovertemplate: "%{customdata}<br>속도 차이: %{y:+.2f}%<extra></extra>",
      },
    ];
  }, [visibleItems, xLabels, fullNames, flagTempoPct, palette]);

  const tempoBarLayout: Partial<Layout> = useMemo(() => {
    const finiteAbs = visibleItems
      .map((it) => it.result.summary.tempo_dev_pct)
      .filter((v): v is number => v !== null && Number.isFinite(v))
      .map((v) => Math.abs(v));
    const maxAbs = Math.max(flagTempoPct * 1.3, ...finiteAbs);
    const lim = Math.ceil(maxAbs * 1.2);
    return {
      title: {
        text: "테이크별 전체 속도 차이 (% · 0%에 가까울수록 원곡 속도)",
        font: { size: 13, color: palette.text },
      },
      height: 290,
      margin: { t: 44, r: 16, b: 56, l: 52 },
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: palette.plotBg,
      font: { family: "BusanDandiGothic, sans-serif", size: 12, color: palette.text },
      hoverlabel: {
        bgcolor: palette.hoverBg,
        bordercolor: palette.hoverBorder,
        align: "left",
        font: {
          color: palette.hoverText,
          size: 13,
          family: "'BusanDandiGothic', sans-serif",
        },
      },
      yaxis: {
        title: { text: "%" },
        range: [-lim, lim],
        zeroline: true,
        zerolinecolor: palette.zeroLineBar,
        gridcolor: palette.grid,
        fixedrange: true,
      },
      xaxis: { fixedrange: true },
      showlegend: false,
      shapes: [
        {
          type: "line",
          xref: "paper",
          x0: 0,
          x1: 1,
          y0: flagTempoPct,
          y1: flagTempoPct,
          line: { color: palette.amber, width: 1.4, dash: "dot" },
        },
        {
          type: "line",
          xref: "paper",
          x0: 0,
          x1: 1,
          y0: -flagTempoPct,
          y1: -flagTempoPct,
          line: { color: palette.amber, width: 1.4, dash: "dot" },
        },
      ],
    };
  }, [visibleItems, flagTempoPct, palette]);

  return (
    <section className="panel take-compare-panel" aria-label="반복 테이크 비교">
      <div className="take-compare-header">
        <div>
          <h2 className="panel-title">
            반복 테이크 비교
            {usingPreview && (
              <span className="take-preview-badge">예시 미리보기</span>
            )}
          </h2>
          <p className="feedback-subtitle">
            같은 기준 음원에 대한 여러 합주 테이크의 속도·박자 참고 지표를 표와
            막대그래프로 나란히 비교합니다.
          </p>
        </div>

        <div className="take-compare-controls">
          {refOptions.length > 1 && (
            <label className="take-ref-select-wrap">
              <span className="take-ref-label">기준 음원</span>
              <select
                className="take-ref-select"
                value={effectiveRef}
                onChange={(e) => handleSelectRef(e.target.value)}
              >
                {refOptions.map((opt) => (
                  <option key={opt.filename} value={opt.filename}>
                    {opt.filename} ({opt.count}개)
                  </option>
                ))}
              </select>
            </label>
          )}
          {!hasMultipleRealTakes && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setShowPreview((v) => !v)}
            >
              {showPreview ? "미리보기 닫기" : "예시 3-테이크 비교 미리보기"}
            </button>
          )}
        </div>
      </div>

      {!hasMultipleRealTakes && !showPreview ? (
        <div className="take-empty-state">
          <p>
            현재 기준 음원(<strong>{effectiveRef}</strong>)에 저장된 분석 기록이{" "}
            <strong>{matchingSessions.length}개</strong>입니다. 같은 기준 음원으로
            합주 녹음을 2개 이상 분석하면 자동으로 테이크별 변화가 여기에 비교됩니다.
          </p>
        </div>
      ) : (
        <>
          {allItems.length > 2 && !usingPreview && (
            <div className="take-chips" role="group" aria-label="비교할 테이크 선택">
              {allItems.map((item) => {
                const checked = !excludedIds[item.id];
                return (
                  <label key={item.id} className="take-chip" data-checked={checked}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleItem(item.id)}
                    />
                    <span>{item.label}</span>
                  </label>
                );
              })}
            </div>
          )}

          {deltaSummary && (
            <div className="take-delta-strip">
              <span>
                첫 테이크 → 최근 테이크 참고 변화:
                {deltaSummary.maeDiff !== null && (
                  <strong>
                    {" "}
                    박자 어긋남(MAE){" "}
                    {deltaSummary.maeDiff <= 0
                      ? `${Math.abs(deltaSummary.maeDiff).toFixed(1)}ms 감소`
                      : `${deltaSummary.maeDiff.toFixed(1)}ms 증가`}
                  </strong>
                )}
                {deltaSummary.tempoAbsDiff !== null && (
                  <span>
                    {" "}
                    · 속도 오차 크기{" "}
                    {deltaSummary.tempoAbsDiff <= 0
                      ? `${Math.abs(deltaSummary.tempoAbsDiff).toFixed(2)}%p 감소`
                      : `${deltaSummary.tempoAbsDiff.toFixed(2)}%p 증가`}
                  </span>
                )}
              </span>
            </div>
          )}

          <div className="take-table-wrap">
            <table className="take-table">
              <thead>
                <tr>
                  <th>테이크</th>
                  <th>전체 속도 차이</th>
                  <th>평균 어긋남 (MAE)</th>
                  <th>큰 오차 (RMSE)</th>
                  <th>흔들림 폭 (SD)</th>
                  <th>박자 매칭률</th>
                  <th>문제 구간</th>
                </tr>
              </thead>
              <tbody>
                {visibleItems.map((item, idx) => {
                  const s = item.result.summary;
                  const bpmPerf = getPerfBpm(
                    item.result.meta.bpm_ref,
                    s.tempo_dev_pct
                  );
                  const flaggedCount = item.result.sections.filter((sec) =>
                    sec.flags.some(
                      (f) => f !== "no_onsets" && f !== "arrangement_diff"
                    )
                  ).length;
                  const isActive = !item.isPreview && item.id === activeSessionId;

                  return (
                    <tr key={item.id} data-active={isActive}>
                      <td>
                        <div className="take-name-cell">
                          <span className="take-order-pill">T{idx + 1}</span>
                          {item.isPreview ? (
                            <span>{item.label}</span>
                          ) : (
                            <button
                              type="button"
                              className="take-link-btn"
                              onClick={() => onSelectSession(item.id)}
                              title="이 테이크 상세 그래프 보기"
                            >
                              {item.label}
                            </button>
                          )}
                          {isActive && <span className="take-active-tag">현재</span>}
                        </div>
                      </td>
                      <td>
                        {formatPct(s.tempo_dev_pct, true)}
                        {bpmPerf !== null && (
                          <span className="take-sub-metric">
                            {" "}
                            ({bpmPerf.toFixed(1)} BPM)
                          </span>
                        )}
                      </td>
                      <td>{formatMs(s.mae_ms)}</td>
                      <td>{formatMs(s.rmse_ms)}</td>
                      <td>{formatMs(s.sd_ms)}</td>
                      <td>{(s.coverage * 100).toFixed(1)}%</td>
                      <td>{flaggedCount}개</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="take-charts-grid">
            <div className="take-chart-box">
              <SimplePlotlyBar data={timingBarData} layout={timingBarLayout} />
            </div>
            <div className="take-chart-box">
              <SimplePlotlyBar data={tempoBarData} layout={tempoBarLayout} />
            </div>
          </div>
        </>
      )}
    </section>
  );
}
