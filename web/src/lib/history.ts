import type { AnalyzeResult } from "../types/analyze";
import { assertAnalyzeResult, loadDemoFixture } from "./api";

export interface AnalysisSession {
  id: string;
  name: string;
  createdAt: string;
  source: "demo" | "api";
  result: AnalyzeResult;
}

const STORAGE_KEY = "bandsync_ai_history_v1";
const MAX_SESSIONS = 15;
export const DEMO_SESSION_ID = "demo-sample-session";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stripExtension(filename: string): string {
  return filename.replace(/\.[^/.]+$/, "").trim() || filename;
}

export function buildDefaultSessionName(result: AnalyzeResult): string {
  const base = stripExtension(result.meta.perf.filename);
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const hh = String(now.getHours()).padStart(2, "0");
  const min = String(now.getMinutes()).padStart(2, "0");
  return `${base} · ${mm}/${dd} ${hh}:${min}`;
}

export function createDemoSession(): AnalysisSession {
  const fixture = loadDemoFixture();
  return {
    id: DEMO_SESSION_ID,
    name: "샘플 예시 · 120 BPM 합주",
    createdAt: new Date().toISOString(),
    source: "demo",
    result: fixture,
  };
}

export function createApiSession(result: AnalyzeResult): AnalysisSession {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  return {
    id,
    name: buildDefaultSessionName(result),
    createdAt: new Date().toISOString(),
    source: "api",
    result,
  };
}

export function loadHistorySessions(): AnalysisSession[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [createDemoSession()];
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [createDemoSession()];
    }

    const valid: AnalysisSession[] = [];
    for (const item of parsed) {
      if (!isRecord(item)) continue;
      if (
        typeof item.id !== "string" ||
        typeof item.name !== "string" ||
        typeof item.createdAt !== "string" ||
        (item.source !== "demo" && item.source !== "api")
      ) {
        continue;
      }
      try {
        const result = assertAnalyzeResult(item.result);
        valid.push({
          id: item.id,
          name: item.name,
          createdAt: item.createdAt,
          source: item.source,
          result,
        });
      } catch {
        // Skip corrupted legacy entries silently
      }
    }

    return valid.length > 0 ? valid.slice(0, MAX_SESSIONS) : [createDemoSession()];
  } catch {
    return [createDemoSession()];
  }
}

/**
 * Persist sessions safely to localStorage, automatically dropping oldest entries
 * if browser storage quota is exceeded.
 */
export function saveHistorySessions(sessions: AnalysisSession[]): void {
  const trimmed = sessions.slice(0, MAX_SESSIONS);
  for (let count = trimmed.length; count >= 1; count -= 1) {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(trimmed.slice(0, count))
      );
      return;
    } catch {
      // Retry with fewer sessions on QuotaExceededError
    }
  }
}

export function formatSessionTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${mm}.${dd} ${hh}:${min}`;
}
