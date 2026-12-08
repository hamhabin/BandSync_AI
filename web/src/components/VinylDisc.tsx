import { useId } from "react";
import { useTheme } from "../lib/theme";

interface VinylDiscProps {
  className?: string;
  labelSubtitle?: string;
  ariaHidden?: boolean;
  /** Keep studio light sheen stationary while grooves & label spin underneath */
  spinGrooves?: boolean;
}

/**
 * Photorealistic Monochrome glossy LP vinyl record with anisotropic conic sheen,
 * ultra-fine micro-grooves, specular bevel rim, and white editorial center label.
 * Built with pure layered CSS + crisp SVG (zero WebGL/Three.js overhead).
 */
export function VinylDisc({
  className,
  labelSubtitle = "TEMPO & TIMING",
  ariaHidden = true,
  spinGrooves = false,
}: VinylDiscProps) {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const uid = useId().replace(/:/g, "");
  const arcPathId = `vinyl-arc-${uid}`;

  return (
    <div
      className={`vinyl-disc-root ${spinGrooves ? "is-spinning" : ""} ${className ?? ""}`}
      aria-hidden={ariaHidden}
    >
      {/* Layer 1: Rotating vinyl body with ultra-dense micro-grooves & track bands */}
      <div className="vinyl-grooves-layer" />

      {/* Layer 2: Stationary anisotropic metallic studio reflection (matches glossy LP physics) */}
      <div className="vinyl-sheen-layer" />

      {/* Layer 3: Crisp specular bevel rim & gleaming track-divider highlight rings */}
      <svg
        viewBox="0 0 500 500"
        className="vinyl-rim-svg"
        focusable="false"
        aria-hidden="true"
      >
        {/* Outer razor-sharp metallic rim */}
        <circle
          cx="250"
          cy="250"
          r="247"
          fill="none"
          stroke="#050506"
          strokeWidth="4"
        />
        <circle
          cx="250"
          cy="250"
          r="244.5"
          fill="none"
          stroke="#ffffff"
          strokeWidth="1.25"
          strokeOpacity="0.65"
        />
        <circle
          cx="250"
          cy="250"
          r="241"
          fill="none"
          stroke="#000000"
          strokeWidth="2.5"
          strokeOpacity="0.9"
        />

        {/* Glossy track divider grooves catching light (like physical LP track gaps) */}
        <circle
          cx="250"
          cy="250"
          r="204"
          fill="none"
          stroke="#040405"
          strokeWidth="2.4"
          strokeOpacity="0.88"
        />
        <circle
          cx="250"
          cy="250"
          r="202.4"
          fill="none"
          stroke="#ffffff"
          strokeWidth="0.7"
          strokeOpacity="0.32"
        />
        <circle
          cx="250"
          cy="250"
          r="158"
          fill="none"
          stroke="#040405"
          strokeWidth="2.4"
          strokeOpacity="0.88"
        />
        <circle
          cx="250"
          cy="250"
          r="156.5"
          fill="none"
          stroke="#ffffff"
          strokeWidth="0.75"
          strokeOpacity="0.35"
        />

        {/* Deep obsidian run-out deadwax zone around center label */}
        <circle
          cx="250"
          cy="250"
          r="112"
          fill="#060607"
          fillOpacity="0.82"
          stroke="#18181b"
          strokeWidth="1.4"
        />
        <circle
          cx="250"
          cy="250"
          r="109.5"
          fill="none"
          stroke="#ffffff"
          strokeWidth="0.65"
          strokeOpacity="0.28"
        />
        <circle
          cx="250"
          cy="250"
          r="94"
          fill="#040405"
          stroke="#27272a"
          strokeWidth="1"
        />
      </svg>

      {/* Layer 4: Rotating matte film-ivory center label (high-contrast monochrome film look) */}
      <svg
        viewBox="0 0 500 500"
        className="vinyl-label-svg"
        focusable="false"
        aria-hidden="true"
      >
        <defs>
          <path
            id={arcPathId}
            d="M 250,322 A 72,72 0 1,1 250,178"
            fill="none"
          />
          <radialGradient id={`label-grad-${uid}`} cx="38%" cy="34%" r="72%">
            <stop offset="0%" stopColor="#f2f1ee" />
            <stop offset="72%" stopColor="#e3e1dc" />
            <stop offset="100%" stopColor="#d4d2cc" />
          </radialGradient>
        </defs>

        <circle
          cx="250"
          cy="250"
          r="88"
          fill={isDark ? `url(#label-grad-${uid})` : "#ffffff"}
        />
        <circle
          cx="250"
          cy="250"
          r="81"
          fill="none"
          stroke={isDark ? "#141518" : "#141416"}
          strokeWidth="1"
          strokeOpacity={isDark ? "0.65" : "0.72"}
        />

        <text
          fill={isDark ? "#2d2f36" : "#3f3f46"}
          fontSize="6.6"
          letterSpacing="2.2"
          fontWeight="500"
        >
          <textPath href={`#${arcPathId}`} startOffset="12%">
            BANDSYNC AI · REHEARSAL LAB · 2026
          </textPath>
        </text>

        <g transform="translate(274, 224) rotate(-8)">
          <text
            x="14"
            y="26"
            textAnchor="middle"
            fill={isDark ? "#0e0f11" : "#0b0b0d"}
            fontFamily="'LevelUp', 'BusanDandiGothic', sans-serif"
            fontSize="31"
            fontWeight="700"
            fontStyle="italic"
            letterSpacing="-0.5"
          >
            B
          </text>
          <rect
            x="0"
            y="31"
            width="28"
            height="3.6"
            fill={isDark ? "#0e0f11" : "#0b0b0d"}
          />
          <text
            x="14"
            y="43"
            textAnchor="middle"
            fill={isDark ? "#18191d" : "#18181b"}
            fontFamily="'LevelUp', 'BusanDandiGothic', sans-serif"
            fontSize="5.4"
            fontWeight="700"
            letterSpacing="1.2"
          >
            BANDSYNC
          </text>
          <text
            x="14"
            y="50"
            textAnchor="middle"
            fill={isDark ? "#5c5e66" : "#71717a"}
            fontSize="4.1"
            fontWeight="500"
            letterSpacing="0.8"
          >
            {labelSubtitle}
          </text>
        </g>

        {/* Center spindle hole */}
        <circle cx="250" cy="250" r="7.5" fill={isDark ? "#0e0f11" : "#0b0b0d"} />
        <circle
          cx="250"
          cy="250"
          r="9.2"
          fill="none"
          stroke={isDark ? "#a6a7ab" : "#d4d4d8"}
          strokeWidth="0.9"
        />
      </svg>
    </div>
  );
}
