import { useEffect, useId, useState } from "react";
import { validateGroupBarsInput } from "../lib/sectionGrouping";

interface GroupBarsFieldProps {
  /** Group size applied to this song (already capped at its bar count). */
  groupBars: number;
  /** Saved preference, which may exceed this song's bar count. */
  storedGroupBars: number;
  totalBars: number;
  onGroupBarsChange: (bars: number) => void;
}

/** Issue #8: direct numeric input for the section group size (N마디 묶음). */
export function GroupBarsField({
  groupBars,
  storedGroupBars,
  totalBars,
  onGroupBarsChange,
}: GroupBarsFieldProps) {
  const [draft, setDraft] = useState(String(groupBars));
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const hintId = useId();

  // Follow external changes (another song with fewer bars, stored value restored, ...)
  useEffect(() => {
    setDraft(String(groupBars));
    setError(null);
  }, [groupBars, totalBars]);

  const handleChange = (raw: string) => {
    setDraft(raw);
    const check = validateGroupBarsInput(raw, totalBars);
    if (check.ok) {
      setError(null);
      if (check.value !== storedGroupBars) onGroupBarsChange(check.value);
    } else {
      setError(check.message);
    }
  };

  const handleBlur = () => {
    // leaving an invalid value: fall back to what is currently shown
    if (error) {
      setDraft(String(groupBars));
      setError(null);
    }
  };

  if (totalBars <= 0) return null;
  const isCapped = storedGroupBars > totalBars;

  return (
    <div className="group-bars-field">
      <label className="group-bars-label" htmlFor={inputId}>
        묶음 단위
      </label>
      <input
        id={inputId}
        className={`group-bars-input ${error ? "is-invalid" : ""}`}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        value={draft}
        aria-invalid={error !== null}
        aria-describedby={hintId}
        onChange={(e) => handleChange(e.target.value)}
        onBlur={handleBlur}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      <span className="group-bars-unit">마디</span>
      <span
        id={hintId}
        className={`group-bars-hint ${error ? "is-error" : ""}`}
        role={error ? "alert" : undefined}
      >
        {error ??
          (isCapped
            ? `저장된 ${storedGroupBars}마디가 이 곡 전체(${totalBars}마디)보다 커서 ${totalBars}마디로 보여 줍니다.`
            : `1~${totalBars} 사이 정수 · 다음 분석에도 유지됩니다.`)}
      </span>
    </div>
  );
}
