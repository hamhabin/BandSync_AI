import { Moon, Sun } from "lucide-react";
import { useTheme } from "../lib/theme";

interface ThemeToggleProps {
  className?: string;
}

export function ThemeToggle({ className }: ThemeToggleProps) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";
  const nextLabel = isDark ? "라이트" : "다크";
  const actionLabel = isDark ? "라이트 모드로 전환" : "다크 모드로 전환";

  return (
    <button
      type="button"
      className={`theme-toggle-btn ${className ?? ""}`}
      onClick={toggleTheme}
      aria-label={actionLabel}
      title={actionLabel}
      data-theme-current={theme}
    >
      {isDark ? (
        <Sun
          size={15}
          strokeWidth={1.8}
          absoluteStrokeWidth
          aria-hidden="true"
        />
      ) : (
        <Moon
          size={15}
          strokeWidth={1.8}
          absoluteStrokeWidth
          aria-hidden="true"
        />
      )}
      <span>{nextLabel}</span>
    </button>
  );
}
