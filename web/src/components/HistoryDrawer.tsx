import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { formatCoverage, formatMs, formatPct } from "../lib/analysis";
import {
  formatSessionTimestamp,
  type AnalysisSession,
} from "../lib/history";
import { VinylDisc } from "./VinylDisc";

interface HistoryDrawerProps {
  sessions: AnalysisSession[];
  activeSessionId: string;
  onSelectSession: (id: string) => void;
  onRenameSession: (id: string, nextName: string) => void;
  onDeleteSession: (id: string) => void;
  onStartNewAnalysis: () => void;
  onReplayIntro: () => void;
}

interface ContextMenuState {
  sessionId: string;
  x: number;
  y: number;
}

const MENU_WIDTH = 168;
const MENU_HEIGHT = 92;

export function HistoryDrawer({
  sessions,
  activeSessionId,
  onSelectSession,
  onRenameSession,
  onDeleteSession,
  onStartNewAnalysis,
  onReplayIntro,
}: HistoryDrawerProps) {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");

  const closeTimerRef = useRef<number | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  const isOpen = hovered || pinned || contextMenu !== null || editingId !== null;

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const handleZoneEnter = () => {
    clearCloseTimer();
    setHovered(true);
  };

  const handleZoneLeave = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setHovered(false);
    }, 180);
  };

  useEffect(() => {
    return () => clearCloseTimer();
  }, []);

  useEffect(() => {
    if (editingId && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [editingId]);

  // Close context menu or pinned drawer on outside click / Escape
  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (contextMenu && menuRef.current && !menuRef.current.contains(target)) {
        setContextMenu(null);
      }
      if (
        pinned &&
        drawerRef.current &&
        !drawerRef.current.contains(target) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        setPinned(false);
      }
    };

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        if (contextMenu) {
          setContextMenu(null);
        } else if (editingId) {
          setEditingId(null);
        } else if (pinned || hovered) {
          setPinned(false);
          setHovered(false);
        }
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [contextMenu, editingId, pinned, hovered]);

  const openContextMenuAt = (sessionId: string, clientX: number, clientY: number) => {
    const clampedX = Math.min(
      Math.max(clientX, 8),
      window.innerWidth - MENU_WIDTH - 8
    );
    const clampedY = Math.min(
      Math.max(clientY, 8),
      window.innerHeight - MENU_HEIGHT - 8
    );
    setContextMenu({ sessionId, x: clampedX, y: clampedY });
  };

  const handleRowContextMenu = (
    event: ReactMouseEvent<HTMLElement>,
    sessionId: string
  ) => {
    event.preventDefault();
    event.stopPropagation();
    openContextMenuAt(sessionId, event.clientX, event.clientY);
  };

  const beginRename = (sessionId: string) => {
    const target = sessions.find((s) => s.id === sessionId);
    if (!target) return;
    setContextMenu(null);
    setEditingId(sessionId);
    setDraftName(target.name);
  };

  const commitRename = () => {
    if (!editingId) return;
    const trimmed = draftName.trim();
    if (trimmed.length > 0) {
      onRenameSession(editingId, trimmed);
    }
    setEditingId(null);
  };

  const handleRenameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitRename();
    } else if (event.key === "Escape") {
      event.preventDefault();
      setEditingId(null);
    }
  };

  const handleDelete = (sessionId: string) => {
    setContextMenu(null);
    if (editingId === sessionId) setEditingId(null);
    onDeleteSession(sessionId);
  };

  return (
    <>
      <div
        ref={drawerRef}
        className={`history-zone ${isOpen ? "is-open" : ""}`}
        onMouseEnter={handleZoneEnter}
        onMouseLeave={handleZoneLeave}
      >
        {/* Docked Left-Edge LP Peek Handle (only right arc visible when closed) */}
        <button
          type="button"
          className={`docked-vinyl-handle ${isOpen ? "is-open" : ""}`}
          aria-label={isOpen ? "분석 기록 서랍 닫기" : "분석 기록 서랍 열기"}
          aria-expanded={isOpen}
          onClick={() => {
            setPinned((prev) => !prev);
            if (isOpen) setHovered(false);
          }}
        >
          <span className="docked-vinyl-spin">
            <VinylDisc className="docked-vinyl-disc" />
          </span>
          <span className="docked-vinyl-tab" aria-hidden="true">
            기록
          </span>
        </button>

        {/* Slide-Out Analysis History Sidebar */}
        <aside
          className={`history-drawer ${isOpen ? "is-open" : ""}`}
          aria-label="분석 기록 사이드바"
        >
          <div className="history-header">
            <div className="history-header-top">
              <div>
                <h2 className="history-title">
                  분석 기록{" "}
                  <span className="history-count">{sessions.length}</span>
                </h2>
                <p className="history-hint">
                  항목 우클릭으로 이름 변경·삭제
                </p>
              </div>
              <button
                type="button"
                className="history-pin-btn"
                title={pinned ? "서랍 고정 해제" : "서랍 고정"}
                aria-pressed={pinned}
                onClick={() => {
                  if (pinned) {
                    setPinned(false);
                    setHovered(false);
                  } else {
                    setPinned(true);
                  }
                }}
              >
                {pinned ? "고정됨" : "고정"}
              </button>
            </div>

            <button
              type="button"
              className="btn btn-primary history-new-btn"
              onClick={() => {
                onStartNewAnalysis();
                setPinned(false);
                setHovered(false);
              }}
            >
              + 새 합주 분석하기
            </button>
          </div>

          <div className="history-list" role="list">
            {sessions.map((session) => {
              const isActive = session.id === activeSessionId;
              const isEditing = editingId === session.id;
              const { summary } = session.result;

              return (
                <div
                  key={session.id}
                  role="listitem"
                  className={`history-item ${isActive ? "active" : ""}`}
                  onContextMenu={(e) => handleRowContextMenu(e, session.id)}
                >
                  {isEditing ? (
                    <div className="history-rename-wrap">
                      <input
                        ref={renameInputRef}
                        type="text"
                        className="history-rename-input"
                        value={draftName}
                        maxLength={60}
                        aria-label="세션 이름 변경"
                        onChange={(e) => setDraftName(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={handleRenameKeyDown}
                      />
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="history-item-btn"
                      aria-current={isActive ? "true" : undefined}
                      onClick={() => {
                        onSelectSession(session.id);
                      }}
                    >
                      <div className="history-item-head">
                        <span className="history-item-name" title={session.name}>
                          {session.name}
                        </span>
                        <span
                          className={`history-source-tag ${
                            session.source === "api" ? "is-api" : "is-demo"
                          }`}
                        >
                          {session.source === "api" ? "내 합주" : "샘플"}
                        </span>
                      </div>

                      <div className="history-item-meta">
                        <span>{formatSessionTimestamp(session.createdAt)}</span>
                        <span>·</span>
                        <span>
                          {formatPct(summary.tempo_dev_pct, true)} /{" "}
                          {formatMs(summary.mae_ms)}
                        </span>
                        <span>·</span>
                        <span>매칭 {formatCoverage(summary.coverage)}</span>
                      </div>
                    </button>
                  )}

                  {!isEditing && (
                    <button
                      type="button"
                      className="history-more-btn"
                      aria-label={`${session.name} 메뉴 열기`}
                      title="이름 변경 / 삭제 (우클릭 가능)"
                      onClick={(e) => {
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        openContextMenuAt(session.id, rect.right, rect.bottom);
                      }}
                    >
                      ⋯
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div className="history-footer">
            <button
              type="button"
              className="btn btn-secondary btn-sm history-intro-btn"
              onClick={() => {
                setPinned(false);
                setHovered(false);
                onReplayIntro();
              }}
            >
              LP 인트로 다시 보기
            </button>
          </div>
        </aside>
      </div>

      {/* Floating Right-Click Context Menu */}
      {contextMenu && (
        <div
          ref={menuRef}
          role="menu"
          className="history-context-menu"
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          onMouseEnter={clearCloseTimer}
        >
          <button
            type="button"
            role="menuitem"
            className="context-menu-item"
            onClick={() => beginRename(contextMenu.sessionId)}
          >
            이름 변경
          </button>
          <button
            type="button"
            role="menuitem"
            className="context-menu-item is-danger"
            onClick={() => handleDelete(contextMenu.sessionId)}
          >
            기록 삭제
          </button>
        </div>
      )}
    </>
  );
}
