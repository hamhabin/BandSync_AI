import { useCallback, useState } from "react";

/** Chart x-axis display unit (Issue #7). Data stays in seconds; only ticks/labels change. */
export type XAxisUnit = "bar" | "time";

export const X_AXIS_UNIT_STORAGE_KEY = "bandsync.xAxisUnit.v1";
const DEFAULT_X_AXIS_UNIT: XAxisUnit = "bar";

function readStoredUnit(): XAxisUnit {
  if (typeof window === "undefined") return DEFAULT_X_AXIS_UNIT;
  try {
    const stored = window.localStorage.getItem(X_AXIS_UNIT_STORAGE_KEY);
    if (stored === "bar" || stored === "time") return stored;
  } catch {
    // Ignore storage access errors
  }
  return DEFAULT_X_AXIS_UNIT;
}

/** Shared x-axis unit state persisted across analyses (localStorage). */
export function useXAxisUnit(): [XAxisUnit, (unit: XAxisUnit) => void] {
  const [unit, setUnitState] = useState<XAxisUnit>(readStoredUnit);

  const setUnit = useCallback((next: XAxisUnit) => {
    setUnitState(next);
    try {
      window.localStorage.setItem(X_AXIS_UNIT_STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors
    }
  }, []);

  return [unit, setUnit];
}
