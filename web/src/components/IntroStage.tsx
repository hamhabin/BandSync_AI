import { VinylDisc } from "./VinylDisc";

interface IntroStageProps {
  isRolling: boolean;
  onEnter: () => void;
}

export function IntroStage({ isRolling, onEnter }: IntroStageProps) {
  return (
    <div
      className={`intro-stage ${isRolling ? "is-rolling" : ""}`}
      role="region"
      aria-label="BandSync AI 인트로"
    >
      <div className="intro-stage-grid">
        {/* Left: Giant Editorial Poster Wordmark (LevelUp) */}
        <div className="intro-hero-copy">
          <div className="intro-poster-title" aria-label="BANDSYNC AI">
            <span className="poster-line">BAND</span>
            <span className="poster-line">SYNC</span>
            <span className="poster-line poster-line-accent">AI</span>
            <span className="poster-line poster-line-ghost" aria-hidden="true">
              TEMPO &amp; TIMING
            </span>
          </div>

          <div className="intro-meta-footer">
            <p className="intro-lead">
              기준 음원(원곡) 대비 밴드 합주 템포·박자 편차 분석
            </p>
            <button
              type="button"
              className="intro-cta"
              onClick={onEnter}
              disabled={isRolling}
            >
              LP를 클릭해 분석 시작 <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>

        {/* Right: Oversized 60%+ Viewport Height Vinyl LP */}
        <div className="intro-vinyl-column">
          <button
            type="button"
            className={`intro-vinyl-trigger ${isRolling ? "rolling" : ""}`}
            onClick={onEnter}
            disabled={isRolling}
            aria-label="LP 음반을 클릭하여 합주 분석 대시보드 시작"
          >
            <span className="intro-vinyl-rotator">
              <VinylDisc className="intro-vinyl-disc" spinGrooves={!isRolling} />
            </span>
            <span className="intro-vinyl-shadow" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
