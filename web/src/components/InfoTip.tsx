import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

interface InfoTipProps {
  label: string;
  description: string;
}

const VIEWPORT_MARGIN = 12;

export function InfoTip({ label, description }: InfoTipProps) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [shiftX, setShiftX] = useState(0);
  const tipId = useId();
  const rootRef = useRef<HTMLSpanElement | null>(null);
  const popoverRef = useRef<HTMLSpanElement | null>(null);

  const open = hovered || pinned;

  useEffect(() => {
    if (!open) return;
    const handleOutside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setPinned(false);
        setHovered(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPinned(false);
        setHovered(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) {
      setShiftX(0);
      return;
    }
    const pop = popoverRef.current;
    if (!pop) return;

    // Measure default centered position and clamp inside viewport horizontally
    const rect = pop.getBoundingClientRect();
    let delta = 0;
    if (rect.left < VIEWPORT_MARGIN) {
      delta = VIEWPORT_MARGIN - rect.left;
    } else if (rect.right > window.innerWidth - VIEWPORT_MARGIN) {
      delta = window.innerWidth - VIEWPORT_MARGIN - rect.right;
    }
    setShiftX(delta);
  }, [open]);

  return (
    <span
      ref={rootRef}
      className={`info-tip ${open ? "is-open" : ""}`}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") setHovered(true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") setHovered(false);
      }}
    >
      <button
        type="button"
        className="info-tip-btn"
        aria-label={`${label} 설명 보기`}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setPinned((prev) => !prev);
        }}
      >
        ?
      </button>
      {open && (
        <span
          ref={popoverRef}
          id={tipId}
          role="tooltip"
          className="info-tip-popover"
          style={
            shiftX !== 0
              ? { transform: `translateX(calc(-50% + ${shiftX}px))` }
              : undefined
          }
        >
          <strong>{label}</strong>
          <span>{description}</span>
        </span>
      )}
    </span>
  );
}
