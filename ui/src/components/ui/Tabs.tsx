import React from "react";
import { cx } from "./cx";

export interface TabItem {
  id: string;
  label: React.ReactNode;
  // Optional trailing count, e.g. number of documents behind the tab.
  count?: number;
  disabled?: boolean;
}

interface TabsProps {
  tabs: TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  className?: string;
}

/**
 * Underlined tab strip. Implements the roving-focus keyboard pattern:
 * arrows move between tabs, Home/End jump to the ends.
 */
export const Tabs: React.FC<TabsProps> = ({
  tabs,
  activeId,
  onChange,
  className,
}) => {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);

  const move = (from: number, delta: number) => {
    const enabled = tabs
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => !t.disabled);
    if (enabled.length === 0) return;
    const position = enabled.findIndex(({ i }) => i === from);
    const next =
      enabled[(position + delta + enabled.length) % enabled.length];
    onChange(next.t.id);
    refs.current[next.i]?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent, index: number) => {
    if (e.key === "ArrowRight") {
      e.preventDefault();
      move(index, 1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      move(index, -1);
    } else if (e.key === "Home") {
      e.preventDefault();
      move(-1, 1);
    } else if (e.key === "End") {
      e.preventDefault();
      move(0, -1);
    }
  };

  return (
    <div
      role="tablist"
      className={cx("flex items-center gap-0.5 border-b border-line", className)}
    >
      {tabs.map((tab, index) => {
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              refs.current[index] = el;
            }}
            role="tab"
            type="button"
            aria-selected={active}
            disabled={tab.disabled}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={(e) => onKeyDown(e, index)}
            className={cx(
              "-mb-px flex items-center gap-1.5 border-b-2 px-2.5 py-1.5",
              "text-[12px] transition-colors duration-150",
              "cursor-pointer disabled:cursor-not-allowed disabled:text-ink-muted/50",
              active
                ? "border-accent text-ink"
                : "border-transparent text-ink-dim hover:text-ink"
            )}
          >
            {tab.label}
            {tab.count !== undefined && (
              <span
                className={cx(
                  "rounded-xs px-1 font-mono text-[10px] tabular-nums",
                  active
                    ? "bg-accent/15 text-accent"
                    : "bg-surface-raised text-ink-muted"
                )}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
