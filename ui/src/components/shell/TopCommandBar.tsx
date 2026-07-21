import React from "react";
import { BookOpen } from "lucide-react";
import { HealthState } from "../../api/system";
import { SidebarToggle } from "./Sidebar";
import { Badge, Tone } from "../ui";

const DOCS_URL = "https://github.com/PerminovEugene/Embeddorium/tree/master/docs";

const HEALTH_TONE: Record<HealthState, Tone> = {
  healthy: "ok",
  unreachable: "danger",
  checking: "neutral",
};

const HEALTH_TEXT: Record<HealthState, string> = {
  healthy: "healthy",
  unreachable: "unreachable",
  checking: "checking",
};

interface TopCommandBarProps {
  health: HealthState;
  onOpenSidebar: () => void;
}

/**
 * Global bar: environment and API health.
 *
 * The command palette is still there, but keyboard-only (⌘K / Ctrl+K) — the
 * bar no longer carries a search trigger.
 *
 * Notifications, an app version and a user menu were all part of the original
 * brief but have nothing behind them here — there is no notification feature,
 * no version endpoint (package.json is still 0.0.0) and no auth, since this
 * runs as a local single-user instance. They are left out rather than stubbed.
 */
export const TopCommandBar: React.FC<TopCommandBarProps> = ({
  health,
  onOpenSidebar,
}) => {
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-surface-sidebar px-3">
      <SidebarToggle onClick={onOpenSidebar} />

      <div className="ml-auto flex items-center gap-1.5">
        <Badge tone="neutral" mono>
          {import.meta.env.MODE}
        </Badge>
        <Badge tone={HEALTH_TONE[health]} dot title="Backend API status">
          {HEALTH_TEXT[health]}
        </Badge>
        <a
          href={DOCS_URL}
          target="_blank"
          rel="noreferrer"
          aria-label="Documentation"
          title="Documentation"
          className="inline-flex h-7 w-7 items-center justify-center rounded-sm text-ink-dim transition-colors duration-150 hover:bg-surface-panel hover:text-ink"
        >
          <BookOpen aria-hidden size={14} />
        </a>
      </div>
    </header>
  );
};
