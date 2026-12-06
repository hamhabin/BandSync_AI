import { getSixteenthNoteMs } from "../lib/analysis";
import { ReadingGuideDemo } from "../stageshow/ReadingGuideDemo";

interface ReadingGuideProps {
  bpmRef: number;
  flagDeltaMs: number;
  flagTempoPct: number;
  minCoverage: number;
  expanded: boolean;
  onClose?: () => void;
}

export function ReadingGuide({
  bpmRef,
  flagDeltaMs,
  flagTempoPct,
  minCoverage,
  expanded,
  onClose,
}: ReadingGuideProps) {
  if (!expanded) return null;
  const sixteenthMs = getSixteenthNoteMs(bpmRef);

  return (
    <section className="guide-box" aria-label="지표 읽는 법 안내">
      <div className="guide-body">
        <div className="guide-visual-wrap">
          <div className="guide-visual-head">
            <span className="guide-visual-badge">10초 시각 시연</span>
            <span className="guide-visual-caption">
              같은 마디에서도 <strong>템포 흐름(%)</strong>과{" "}
              <strong>개별 박자 편차 δ(ms)</strong>가 따로 읽히는 모습을
              확인하세요 · {bpmRef.toFixed(0)} BPM 기준 16분음표 ≈{" "}
              {sixteenthMs.toFixed(0)}ms
            </span>
            {onClose && (
              <button
                type="button"
                className="btn btn-secondary btn-sm guide-close-btn"
                onClick={onClose}
              >
                가이드 닫기 ▲
              </button>
            )}
          </div>
          <div className="guide-visual-stage">
            <ReadingGuideDemo />
          </div>
        </div>

        <div className="guide-grid">
          <div className="guide-item">
            <h4>1. 템포 변화 (Tempo Deviation, %)</h4>
            <p>
              합주 속도가 기준 음원(원곡)보다{" "}
              <strong>위(+)면 빠름(달림)</strong>,{" "}
              <strong>아래(−)면 느림(처짐)</strong>입니다. 점선(±
              {flagTempoPct}%)을 벗어나면 템포 이탈 구간으로 표시됩니다.
            </p>
          </div>
          <div className="guide-item">
            <h4>2. 개별 박자 흔들림 (타이밍 편차 δ, ms)</h4>
            <p>
              구간 전체 속도 흐름을 뺀 뒤 각 박자의 어긋남을 보여줍니다.{" "}
              <strong>위(+)는 박자 밀림(늦음)</strong>,{" "}
              <strong>아래(−)는 박자 앞섬(빠름)</strong>입니다.{" "}
              <code>10ms = 0.01초</code>이며, 현재{" "}
              <strong>
                {bpmRef.toFixed(1)} BPM 기준 16분음표 1칸 ≈{" "}
                {sixteenthMs.toFixed(0)}ms
              </strong>
              입니다(점선 ±{flagDeltaMs}ms).
            </p>
          </div>
          <div className="guide-item">
            <h4>3. 평균 오차(MAE) vs 큰 어긋남(RMSE) vs 흔들림(SD)</h4>
            <p>
              <strong>MAE</strong>는 평균 어긋남 크기, <strong>RMSE</strong>는
              유독 크게 튄 박자가 있을수록 커지는 값, <strong>SD</strong>는
              박자가 일정한지 들쭉날쭉한지 보여줍니다.
            </p>
          </div>
          <div className="guide-item">
            <h4>4. 박자 매칭률 (Coverage, %)</h4>
            <p>
              기준 음원의 박자(어택) 중 합주 녹음에서 짝을 찾은 비율입니다.{" "}
              <strong>{(minCoverage * 100).toFixed(0)}% 미만</strong>이면
              소음·구간 불일치 등으로 비교 신뢰도가 낮을 수 있으니 참고용으로
              확인하세요.
            </p>
          </div>
        </div>
        <p className="guide-note">
          ※ 모든 수치는 연주 실력 점수나 악기별 평가가 아니라,{" "}
          <strong>밴드 전체 믹스의 기준 음원(원곡) 대비 참고 지표</strong>
          입니다.
        </p>
      </div>
    </section>
  );
}
