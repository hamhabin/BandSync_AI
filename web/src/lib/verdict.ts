import {
  describeSixteenthRatio,
  formatBarRange,
  getPerfBpm,
  getThresholds,
  hasGlobalLowCoverage,
  hasProblemFlag,
  isInformationalFlag,
} from "./analysis";
import { buildPracticeGuides, type SectionPracticeGuide } from "./practice";
import type { AnalyzeResult, SectionMetrics } from "../types/analyze";

/**
 * Issue #10: rule-based (no AI) one-line conclusion and status badges.
 * SPEC §9: no numeric scores — only status words derived from the engine thresholds.
 */

export type StatusLevel = "stable" | "tempo" | "timing" | "focus" | "check" | "excluded";

export const STATUS_LABEL: Record<StatusLevel, string> = {
  stable: "안정",
  tempo: "템포 주의",
  timing: "박자 주의",
  focus: "집중 연습 필요",
  check: "확인 필요",
  excluded: "평가 제외",
};

/** Status word for one section (group of bars). */
export function getSectionStatus(sec: SectionMetrics): StatusLevel {
  const hasTempo = sec.flags.includes("tempo");
  const hasTiming = sec.flags.includes("timing");
  if (sec.flags.includes("low_coverage")) return "check";
  if (hasTempo && hasTiming) return "focus";
  if (hasTempo) return "tempo";
  if (hasTiming) return "timing";
  if (sec.flags.some(isInformationalFlag)) return "excluded";
  return "stable";
}

export interface ResultVerdict {
  status: StatusLevel;
  /** One sentence: overall tempo + the section to look at first. */
  headline: string;
  /** What to do at the next rehearsal (from the practice guide), or null. */
  nextAction: string | null;
  focusGuide: SectionPracticeGuide | null;
  problemCount: number;
  evaluatedCount: number;
  /** "120 → 114 BPM" style tempo text, or null when tempo could not be measured. */
  bpmText: string | null;
  tempoWord: string;
  timingText: string | null;
}

function describeFocus(guide: SectionPracticeGuide): string {
  const sec = guide.section;
  const bars = formatBarRange(sec.bar_start, sec.bar_end);
  switch (guide.category) {
    case "tempo_and_timing":
      return `${bars}에서 속도와 박자가 함께 흔들렸습니다`;
    case "tempo_only":
      return `${bars}에서 속도가 ${
        sec.tempo_dev_pct !== null && sec.tempo_dev_pct > 0 ? "빨라졌습니다" : "처졌습니다"
      }`;
    case "timing_only":
      return `${bars}에서 박자가 흔들렸습니다`;
    case "low_coverage":
      return `${bars}은 비교가 잘 되지 않아 녹음 상태 확인이 필요합니다`;
  }
}

export function buildVerdict(result: AnalyzeResult): ResultVerdict {
  const { summary, meta } = result;
  const { flagDeltaMs, flagTempoPct } = getThresholds(result);
  const guides = buildPracticeGuides(result);
  const focusGuide = guides[0] ?? null;
  const problemCount = result.sections.filter(hasProblemFlag).length;
  const evaluatedCount = result.sections.filter(
    (s) => !(s.flags.length > 0 && s.flags.every(isInformationalFlag))
  ).length;

  const tempo = summary.tempo_dev_pct;
  const tempoKnown = tempo !== null && Number.isFinite(tempo);
  const tempoOff = tempoKnown && Math.abs(tempo) > flagTempoPct;
  const perfBpm = getPerfBpm(meta.bpm_ref, tempo);
  const bpmText =
    perfBpm !== null ? `${meta.bpm_ref.toFixed(0)} → ${perfBpm.toFixed(0)} BPM` : null;
  const tempoWord = !tempoKnown
    ? "속도 계산 불가"
    : Math.abs(tempo) < 0.5
      ? "원곡과 거의 같음"
      : `원곡보다 ${Math.abs(tempo).toFixed(1)}% ${tempo > 0 ? "빠름" : "느림"}`;
  const timingText = describeSixteenthRatio(summary.mae_ms, meta.bpm_ref);

  // Overall status
  const maeOff = summary.mae_ms !== null && summary.mae_ms > flagDeltaMs;
  const anyBoth = guides.some((g) => g.category === "tempo_and_timing");
  const problemShare = evaluatedCount > 0 ? problemCount / evaluatedCount : 0;
  let status: StatusLevel;
  if (hasGlobalLowCoverage(result)) {
    status = "check";
  } else if (anyBoth || maeOff || problemShare > 0.5) {
    status = "focus";
  } else if (tempoOff || guides.some((g) => g.category === "tempo_only")) {
    status = "tempo";
  } else if (problemCount > 0) {
    status = guides.every((g) => g.category === "low_coverage") ? "check" : "timing";
  } else {
    status = "stable";
  }

  // Headline: tempo clause + focus clause
  const tempoClause = !tempoKnown
    ? null
    : tempoOff
      ? `전체적으로 원곡보다 약 ${Math.abs(tempo).toFixed(1)}% ${tempo > 0 ? "빨랐고" : "느렸고"}`
      : Math.abs(tempo) >= 1
        ? `전체 속도는 기준 안(원곡보다 ${Math.abs(tempo).toFixed(1)}% ${tempo > 0 ? "빠름" : "느림"})이었고`
        : "전체 속도는 원곡과 비슷했고";
  let headline: string;
  if (focusGuide) {
    const focus = describeFocus(focusGuide);
    headline = tempoClause ? `${tempoClause}, ${focus}.` : `${focus}.`;
  } else if (tempoOff && tempoKnown) {
    headline = `전체적으로 원곡보다 약 ${Math.abs(tempo).toFixed(1)}% ${tempo > 0 ? "빨랐지만" : "느렸지만"}, 구간별로 크게 벗어난 곳은 없습니다.`;
  } else {
    headline = "속도와 박자 모두 기준 범위 안에서 원곡과 잘 맞았습니다.";
  }
  if (problemCount > 1) {
    headline += ` 그 밖에 ${problemCount - 1}곳도 아래에서 확인해 보세요.`;
  }

  let nextAction: string | null = null;
  if (focusGuide) {
    const bars = formatBarRange(focusGuide.section.bar_start, focusGuide.section.bar_end);
    nextAction =
      focusGuide.category === "low_coverage"
        ? `${bars}의 원본 녹음(잡음·편곡 차이)을 먼저 확인한 뒤 다시 분석해 보세요.`
        : `${bars}: ${focusGuide.title}${
            focusGuide.suggestedBpm !== null ? ` (${focusGuide.suggestedBpm} BPM)` : ""
          }`;
  } else if (tempoOff) {
    nextAction = `원곡 ${meta.bpm_ref.toFixed(0)} BPM 클릭에 맞춰 곡 전체를 한 번 더 맞춰 보세요.`;
  }

  return {
    status,
    headline,
    nextAction,
    focusGuide,
    problemCount,
    evaluatedCount,
    bpmText,
    tempoWord,
    timingText,
  };
}
