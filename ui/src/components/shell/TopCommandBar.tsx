import React from "react";
import { BookOpen } from "lucide-react";
import { SidebarToggle } from "./Sidebar";

const DOCS_URL = "https://github.com/PerminovEugene/Embeddorium/tree/master/docs";

interface TopCommandBarProps {
  onOpenSidebar: () => void;
}

/**
 * Global bar: sidebar toggle and a docs link.
 *
 * Environment mode and API health used to live here too, but they duplicated
 * the sidebar footer, so they were removed from the bar.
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
  onOpenSidebar,
}) => {
  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line bg-surface-sidebar px-3">
      <SidebarToggle onClick={onOpenSidebar} />

      <div className="ml-auto flex items-center gap-1.5">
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
