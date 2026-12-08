import { useRef } from "react";
import { ArrowDown } from "lucide-react";
import { BentoShowcase } from "../stageshow/BentoShowcase";
import { HeroSyncDemo } from "../stageshow/HeroSyncDemo";
import { ThemeToggle } from "./ThemeToggle";
import { VinylDisc } from "./VinylDisc";

interface IntroStageProps {
  isRolling: boolean;
  onEnter: () => void;
}

export function IntroStage({ isRolling, onEnter }: IntroStageProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const showcaseRef = useRef<HTMLElement | null>(null);

  const handleScrollToShowcase = () => {
    showcaseRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "start",
    });
  };

  const handleEnterFromBottom = () => {
    if (stageRef.current && stageRef.current.scrollTop > 40) {
      stageRef.current.scrollTo({ top: 0, behavior: "instant" });
    }
    onEnter();
  };

  return (
    <div
      ref={stageRef}
      className={`intro-stage ${isRolling ? "is-rolling" : ""}`}
      role="region"
      aria-label="BandSync AI 인트로"
    >
      <div className="intro-floating-controls">
        <ThemeToggle className="intro-theme-toggle" />
      </div>

      {/* Section 1: Iconic Full-Viewport Poster + Glossy Vinyl LP */}
      <section className="intro-hero-section">
        <div className="intro-stage-grid">
          {/* Left: Giant Editorial Poster Wordmark (LevelUp) */}
          <div className="intro-hero-copy">
            <div className="intro-poster-title" aria-label="BANDSYNC AI">
              <span className="poster-line">BAND</span>
              <span className="poster-line">SYNC</span>
              <span className="poster-line poster-line-accent">AI</span>
              <span
                className="poster-line poster-line-ghost"
                aria-hidden="true"
              >
                TEMPO &amp; TIMING
              </span>
            </div>

            <div className="intro-meta-footer">
              <p className="intro-lead">
                기준 음원(원곡) 대비 밴드 합주 템포·박자 편차 분석
              </p>
              <div className="intro-cta-row">
                <button
                  type="button"
                  className="intro-cta"
                  onClick={onEnter}
                  disabled={isRolling}
                >
                  LP를 클릭해 분석 시작 <span aria-hidden="true">→</span>
                </button>
                <button
                  type="button"
                  className="intro-scroll-cue"
                  onClick={handleScrollToShowcase}
                  disabled={isRolling}
                >
                  기능 미리보기{" "}
                  <ArrowDown
                    size={14}
                    strokeWidth={1.8}
                    absoluteStrokeWidth
                    aria-hidden="true"
                  />
                </button>
              </div>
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
                <VinylDisc
                  className="intro-vinyl-disc"
                  spinGrooves={!isRolling}
                />
              </span>
              <span className="intro-vinyl-shadow" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      {/* Section 2: Full-Scale Stageshow Interactive Product Showcase */}
      <section
        ref={showcaseRef}
        id="intro-showcase"
        className="intro-showcase-section"
        aria-label="BandSync AI 인터랙티브 미리보기"
      >
        <div className="intro-showcase-inner">
          <div className="intro-showcase-block">
            <div className="intro-showcase-head">
              <span className="intro-eyebrow">INTERACTIVE PREVIEW</span>
              <h2 className="intro-showcase-title">
                느려진 걸까, 박자가 어긋난 걸까 — 한 번의 클릭으로 확인합니다
              </h2>
              <p className="intro-showcase-sub">
                문제 구간을 선택하면 템포 변화(%)와 순수 박자 편차 δ(ms) 두
                그래프가 해당 마디로 동기 확대됩니다.
              </p>
            </div>
            <div className="intro-stage-frame">
              <HeroSyncDemo />
            </div>
          </div>

          <div className="intro-showcase-block">
            <div className="intro-showcase-head">
              <span className="intro-eyebrow">SIGNAL ARCHITECTURE</span>
              <h2 className="intro-showcase-title">
                합주 녹음 전체 믹스를 스튜디오 숫자로 기록하는 5가지 장치
              </h2>
            </div>
            <BentoShowcase />
          </div>

          <div className="intro-closing-bar">
            <div className="intro-closing-left">
              <span className="intro-closing-vinyl" aria-hidden="true">
                <VinylDisc spinGrooves={!isRolling} />
              </span>
              <div>
                <strong className="intro-closing-title">
                  지금 바로 합주 녹음을 비교해 보세요
                </strong>
                <p className="intro-closing-sub">
                  샘플 음원 즉시 체험 또는 내 WAV/MP3 파일 업로드 분석을
                  지원합니다.
                </p>
              </div>
            </div>
            <button
              type="button"
              className="intro-cta"
              onClick={handleEnterFromBottom}
              disabled={isRolling}
            >
              대시보드로 들어가기 <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
