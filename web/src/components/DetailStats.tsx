import {
  buildPlainOverview,
  describeRmseVsMae,
  describeSixteenthRatio,
  formatBarRange,
  formatClock,
  formatCoverage,
  formatMs,
  formatPct,
  getSectionTimeRange,
  getThresholds,
  sectionKey,
} from "../lib/analysis";
import { buildPracticeGuides } from "../lib/practice";
import { getSectionStatus, STATUS_LABEL } from "../lib/verdict";
import type { AnalyzeResult, SectionMetrics } from "../types/analyze";
import { InfoTip } from "./InfoTip";

interface DetailStatsProps {
  result: AnalyzeResult;
  selectedSection: SectionMetrics | null;
  onSelectSection: (section: SectionMetrics) => void;
}

/** Issue #10 ④ 자세히 보기: whole-song numbers + per-group detail table. */
export function DetailStats({ result, selectedSection, onSelectSection }: DetailStatsProps) {
  const { summary, meta, sections } = result;
  const { flagDeltaMs, flagTempoPct, minCoverage } = getThresholds(result);
  const refOrigin = meta.ref.range[0];
  const activeKey = selectedSection ? sectionKey(selectedSection) : null;

  const overall: { label: string; abbr: string; tip: string; value: string; sub: string; tone?: string }[] = [
    {
      label: "전체 템포 차이",
      abbr: "Tempo Dev",
      tip: `원곡 대비 전체 평균 속도 차이입니다. (+)는 빠름, (−)는 느림이며 ±${flagTempoPct}%를 넘으면 기준 이탈로 봅니다.`,
      value: formatPct(summary.tempo_dev_pct, true),
      sub: `기준 ±${flagTempoPct}%`,
      tone:
        summary.tempo_dev_pct !== null && Math.abs(summary.tempo_dev_pct) > flagTempoPct
          ? "val-warn"
          : undefined,
    },
    {
      label: "평균 박자 오차",
      abbr: "MAE",
      tip: "전체 템포 차이를 뺀 뒤 개별 박자가 평균적으로 어긋난 정도입니다.",
      value: formatMs(summary.mae_ms),
      sub: describeSixteenthRatio(summary.mae_ms, meta.bpm_ref) ?? `기준 ${flagDeltaMs}ms`,
      tone: summary.mae_ms !== null && summary.mae_ms > flagDeltaMs ? "val-danger" : undefined,
    },
    {
      label: "가끔 크게 튄 박자",
      abbr: "RMSE",
      tip: "크게 어긋난 박자에 더 큰 비중을 둔 평균입니다. MAE보다 확연히 크면 특정 순간 크게 튄 박자가 있다는 뜻입니다.",
      value: formatMs(summary.rmse_ms),
      sub: describeRmseVsMae(summary.mae_ms, summary.rmse_ms),
    },
    {
      label: "박자 일정함 변동폭",
      abbr: "SD",
      tip: "박자 어긋남이 일정한지, 들쭉날쭉한지 보여 주는 변동 폭입니다. 작을수록 리듬 간격이 고릅니다.",
      value: formatMs(summary.sd_ms),
      sub: describeSixteenthRatio(summary.sd_ms, meta.bpm_ref) ?? "리듬 간격의 변동 폭",
    },
    {
      label: "비교된 박자 비율",
      abbr: "Coverage",
      tip: `원곡에서 감지된 박자 중 합주와 짝을 맞춰 비교에 성공한 비율입니다. ${(minCoverage * 100).toFixed(0)}% 미만이면 신뢰도가 낮아집니다.`,
      value: formatCoverage(summary.coverage),
      sub: `${summary.n_ref_onsets}개 중 ${summary.n_matched}개 비교됨`,
      tone: summary.coverage < minCoverage ? "val-purple" : undefined,
    },
  ];

  return (
    <div className="detail-stats">
      <section aria-label="곡 전체 수치">
        <h3 className="detail-heading">곡 전체 수치</h3>
        <p className="detail-overview">
          {buildPlainOverview(result, buildPracticeGuides(result)[0]?.section)}
        </p>
        <div className="detail-overall-grid">
          {overall.map((m) => (
            <article key={m.abbr} className="metric-card">
              <div className="metric-header">
                <span className="metric-title-group">
                  <span className="metric-label">{m.label}</span>
                  <span className="metric-abbr">{m.abbr}</span>
                  <InfoTip label={`${m.label} (${m.abbr})`} description={m.tip} />
                </span>
              </div>
              <div className={`metric-value ${m.tone ?? ""}`}>{m.value}</div>
              <div className="metric-sub">{m.sub}</div>
            </article>
          ))}
        </div>
      </section>

      <section aria-label="구간별 상세 수치">
        <h3 className="detail-heading">구간별 상세 수치</h3>
        <p className="detail-note">
          행을 누르면 두 그래프가 그 구간으로 확대됩니다. 기준: 박자 ±{flagDeltaMs}ms,
          속도 ±{flagTempoPct}%, 매칭률 {(minCoverage * 100).toFixed(0)}% 이상.
        </p>
        <div className="detail-table-wrap">
          <table className="detail-table">
            <thead>
              <tr>
                <th scope="col">구간</th>
                <th scope="col">시간</th>
                <th scope="col">상태</th>
                <th scope="col">평균 오차 (MAE)</th>
                <th scope="col">큰 오차 (RMSE)</th>
                <th scope="col">흔들림 (SD)</th>
                <th scope="col">매칭률</th>
                <th scope="col">템포 차이</th>
              </tr>
            </thead>
            <tbody>
              {sections.map((sec) => {
                const key = sectionKey(sec);
                const range = getSectionTimeRange(sec, result.bars, result);
                const status = getSectionStatus(sec);
                const maeOver = sec.mae_ms !== null && sec.mae_ms > flagDeltaMs;
                const tempoOver =
                  sec.tempo_dev_pct !== null && Math.abs(sec.tempo_dev_pct) > flagTempoPct;
                const covLow = sec.flags.includes("low_coverage");
                return (
                  <tr key={key} className={key === activeKey ? "is-selected" : ""}>
                    <th scope="row">
                      <button
                        type="button"
                        className="detail-row-btn"
                        aria-pressed={key === activeKey}
                        onClick={() => onSelectSection(sec)}
                      >
                        {formatBarRange(sec.bar_start, sec.bar_end)}
                      </button>
                    </th>
                    <td>
                      {range
                        ? `${formatClock(refOrigin + range[0])} ~ ${formatClock(refOrigin + range[1])}`
                        : "—"}
                    </td>
                    <td>
                      <span className={`status-badge status-${status} status-badge-sm`}>
                        {STATUS_LABEL[status]}
                      </span>
                    </td>
                    <td className={maeOver ? "val-danger" : ""}>{formatMs(sec.mae_ms)}</td>
                    <td>{formatMs(sec.rmse_ms)}</td>
                    <td>{formatMs(sec.sd_ms)}</td>
                    <td className={covLow ? "val-purple" : ""}>{formatCoverage(sec.coverage)}</td>
                    <td className={tempoOver ? "val-warn" : ""}>
                      {formatPct(sec.tempo_dev_pct, true)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
