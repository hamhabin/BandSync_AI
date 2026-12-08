import {
  formatBarRange,
  formatMs,
  formatPct,
  getPerfBpm,
  getSixteenthNoteMs,
  getThresholds,
  hasProblemFlag,
} from "./analysis";
import type { AnalyzeResult, SectionMetrics } from "../types/analyze";

export type PracticeCategory =
  | "tempo_and_timing"
  | "tempo_only"
  | "timing_only"
  | "low_coverage";

export interface SectionPracticeGuide {
  section: SectionMetrics;
  category: PracticeCategory;
  priority: number;
  priorityLabel: string;
  title: string;
  reasonSummary: string;
  drillSteps: string[];
  suggestedBpm: number | null;
  lowConfidence: boolean;
}

/**
 * Derive deterministic, SPEC §9-safe rehearsal practice guides for flagged sections.
 * - Uses only measured values from AnalyzeResult (no invented numbers).
 * - Whole-band mix scope only (never blames individual instruments).
 * - Separates tempo issues (BPM drift) from timing issues (beat scatter).
 * - Marks `low_coverage` sections as low confidence and prioritizes re-checking alignment.
 */
export function buildPracticeGuides(
  result: AnalyzeResult
): SectionPracticeGuide[] {
  const bpmRef = result.meta.bpm_ref;
  const sixteenthMs = getSixteenthNoteMs(bpmRef);
  const { minCoverage } = getThresholds(result);
  const flagged = result.sections.filter(hasProblemFlag);

  const guides: SectionPracticeGuide[] = flagged.map((sec) => {
    const hasTempo = sec.flags.includes("tempo");
    const hasTiming = sec.flags.includes("timing");
    const hasLowCov = sec.flags.includes("low_coverage");
    const bpmPerf = getPerfBpm(bpmRef, sec.tempo_dev_pct);
    const barLabel = formatBarRange(sec.bar_start, sec.bar_end);

    if (hasLowCov) {
      return {
        section: sec,
        category: "low_coverage",
        priority: 4,
        priorityLabel: "확인 필요 (신뢰도 낮음)",
        title: "녹음 상태·분석 구간 재확인 우선",
        reasonSummary: `박자 매칭률이 ${(sec.coverage * 100).toFixed(1)}%로 기준(${(minCoverage * 100).toFixed(0)}%) 미만이라 이 구간 수치의 신뢰도가 낮습니다.`,
        drillSteps: [
          `${barLabel}에 편곡 차이, 큰 잡음, 또는 카운트인이 섞였는지 원본 녹음을 먼저 확인해 보세요.`,
          "잡음이나 빈 구간을 제외하도록 분석 구간(시작·종료 초)을 조정해 다시 분석한 뒤 연습 방향을 잡는 것이 안전합니다.",
        ],
        suggestedBpm: null,
        lowConfidence: true,
      };
    }

    if (hasTempo && hasTiming) {
      const slowBpm = Math.max(40, Math.round(bpmRef * 0.85));
      const direction =
        sec.tempo_dev_pct !== null && sec.tempo_dev_pct > 0
          ? "빨라지면서"
          : "느려지면서";
      const bpmNote =
        bpmPerf !== null
          ? `약 ${bpmPerf.toFixed(1)} BPM (${formatPct(sec.tempo_dev_pct, true)})`
          : formatPct(sec.tempo_dev_pct, true);

      return {
        section: sec,
        category: "tempo_and_timing",
        priority: 1,
        priorityLabel: "우선순위 1 · 속도+박자",
        title: "느린 클릭으로 속도 고정 후 박자 맞추기",
        reasonSummary: `전체 속도가 ${bpmNote}으로 ${direction}, 평균 박자 어긋남(${formatMs(sec.mae_ms)})도 함께 커졌습니다.`,
        drillSteps: [
          `1단계(속도 고정): 원곡(${bpmRef.toFixed(0)} BPM)보다 천천히 ${slowBpm} BPM 메트로놈에 맞춰 ${barLabel}만 반복하며 밴드 전체 속도가 변하지 않게 고정해 보세요.`,
          `2단계(박자 정밀도): 속도가 일정해지면 ${bpmRef.toFixed(0)} BPM 원속도로 올려 8분·16분음표 단위로 합주 전체의 어택 시점을 맞춰 보세요.`,
        ],
        suggestedBpm: slowBpm,
        lowConfidence: false,
      };
    }

    if (hasTempo) {
      const isFaster = sec.tempo_dev_pct !== null && sec.tempo_dev_pct > 0;
      const bpmNote =
        bpmPerf !== null
          ? `약 ${bpmPerf.toFixed(1)} BPM (${formatPct(sec.tempo_dev_pct, true)})`
          : formatPct(sec.tempo_dev_pct, true);
      const entryBar = Math.max(1, sec.bar_start - 2);

      return {
        section: sec,
        category: "tempo_only",
        priority: 2,
        priorityLabel: "우선순위 2 · 속도 유지",
        title: isFaster
          ? "구간 전환 시 빨라짐(달림) 억제 연습"
          : "구간 전환 시 처짐(느려짐) 방지 연습",
        reasonSummary: `박자 흔들림(${formatMs(sec.mae_ms)})은 비교적 고르지만, 전체 속도가 기준(${bpmRef.toFixed(0)} BPM) 대비 ${bpmNote}으로 ${isFaster ? "빨라졌습니다" : "처졌습니다"}.`,
        drillSteps: [
          `진입 직전(${entryBar}마디)부터 ${sec.bar_end}마디까지 원곡 속도(${bpmRef.toFixed(0)} BPM) 메트로놈과 함께 연결해 전환 지점에서 속도가 ${isFaster ? "빨라지지" : "떨어지지"} 않도록 체크해 보세요.`,
          "클릭 없이 4마디를 연주한 뒤 다시 클릭을 켜서 밴드 전체 속도가 기준과 얼마나 차이나는지 확인하는 '클릭 온/오프' 연습이 효과적입니다.",
        ],
        suggestedBpm: Math.round(bpmRef),
        lowConfidence: false,
      };
    }

    // timing_only
    const ratioPct =
      sec.mae_ms !== null && sixteenthMs > 0
        ? Math.round((sec.mae_ms / sixteenthMs) * 100)
        : null;
    const feelNote =
      ratioPct !== null ? ` (16분음표의 약 ${ratioPct}%)` : "";

    return {
      section: sec,
      category: "timing_only",
      priority: 3,
      priorityLabel: "우선순위 2 · 박자 흔들림",
      title: "원속도 유지 + 박자 분할(서브디비전) 연습",
      reasonSummary: `전체 속도(${formatPct(sec.tempo_dev_pct, true)})는 기준과 비슷하지만, 그 안에서 평균 박자 어긋남이 ${formatMs(sec.mae_ms)}${feelNote}로 크게 흔들립니다.`,
      drillSteps: [
        `속도는 안정적이므로 ${barLabel}만 짧게 루프하며 합주 전체가 8분·16분음표 분할을 속으로 같이 세면서 강박과 뒷박을 맞춰 보세요.`,
        "구간을 2마디씩 나눠 녹음해 다시 비교하면 박자가 밀리거나 당겨지는 지점을 더 빠르게 좁힐 수 있습니다.",
      ],
      suggestedBpm: Math.round(bpmRef),
      lowConfidence: false,
    };
  });

  // Sort by priority (tempo+timing first, then tempo/timing, low_coverage last),
  // then by how far past the thresholds the section is (#10), then bar order
  const { flagDeltaMs, flagTempoPct } = getThresholds(result);
  const severity = (sec: SectionMetrics) =>
    Math.max(
      sec.mae_ms !== null ? sec.mae_ms / flagDeltaMs : 0,
      sec.tempo_dev_pct !== null ? Math.abs(sec.tempo_dev_pct) / flagTempoPct : 0
    );
  return guides.sort(
    (a, b) =>
      a.priority - b.priority ||
      severity(b.section) - severity(a.section) ||
      a.section.bar_start - b.section.bar_start
  );
}
