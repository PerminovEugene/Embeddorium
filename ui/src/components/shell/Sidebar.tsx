import React from "react";
import { NavLink } from "react-router-dom";
import { PanelLeftClose, X } from "lucide-react";
import { SERVER_URL } from "../consts";
import { HealthState } from "../../api/system";
import { NAV_ITEMS } from "./navigation";
import { IconButton, cx } from "../ui";

const HEALTH_LABEL: Record<HealthState, string> = {
  healthy: "API reachable",
  unreachable: "API unreachable",
  checking: "Checking API…",
};

const HEALTH_DOT: Record<HealthState, string> = {
  healthy: "bg-ok",
  unreachable: "bg-danger",
  checking: "bg-ink-muted",
};

interface SidebarProps {
  health: HealthState;
  // Below 1024px the sidebar becomes an overlay driven by these.
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  health,
  mobileOpen,
  onCloseMobile,
}) => (
  <>
    {/* Scrim, only present while the mobile drawer is open. */}
    {mobileOpen && (
      <div
        className="fixed inset-0 z-30 bg-surface-app/70 lg:hidden"
        onClick={onCloseMobile}
        aria-hidden
      />
    )}

    <aside
      className={cx(
        "z-40 flex w-56 shrink-0 flex-col border-r border-line bg-surface-sidebar",
        // 1024–1439px: narrower rail to give the workspace more room.
        "xl:w-56 lg:w-48",
        // Below 1024px it slides in over the content instead of taking width.
        "max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:w-56",
        "max-lg:transition-transform max-lg:duration-150",
        mobileOpen ? "max-lg:translate-x-0" : "max-lg:-translate-x-full"
      )}
    >
      {/* Wordmark */}
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
        <img
          src="/logo-1.png"
          alt=""
          aria-hidden
          className="h-5 w-5 shrink-0 object-contain"
        />
        <span className="truncate text-[13px] font-semibold tracking-tight text-ink">
          Embeddorium
        </span>
        <IconButton
          label="Close navigation"
          icon={<X size={14} />}
          size="sm"
          onClick={onCloseMobile}
          className="ml-auto lg:hidden"
        />
      </div>

      {/* Primary navigation */}
      <nav aria-label="Primary" className="flex-1 overflow-y-auto p-2">
        <ul className="flex flex-col gap-px">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <li key={to}>
              <NavLink
                to={to}
                end={end}
                onClick={onCloseMobile}
                className={({ isActive }) =>
                  cx(
                    "group relative flex items-center gap-2 rounded-sm px-2 py-1.5",
                    "text-[12px] transition-colors duration-150",
                    isActive
                      ? "bg-accent/10 text-ink"
                      : "text-ink-dim hover:bg-surface-panel hover:text-ink"
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    {/* Accent rail marking the active route. */}
                    <span
                      aria-hidden
                      className={cx(
                        "absolute top-1 bottom-1 -left-2 w-0.5 rounded-r",
                        isActive ? "bg-accent/60" : "bg-transparent"
                      )}
                    />
                    <Icon
                      aria-hidden
                      size={14}
                      className={cx(
                        "shrink-0",
                        isActive ? "text-accent" : "text-ink-muted"
                      )}
                    />
                    <span className="truncate">{label}</span>
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      {/*
        Instance footer. Shows only what the app actually knows: the build
        mode Vite compiled with, the API origin it talks to, and whether that
        API is answering. No CPU/memory/queue readouts — the backend exposes
        no such metrics, so they would be fabricated.
      */}
      <div className="shrink-0 border-t border-line px-3 py-2">
        <div className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={cx(
              "h-1.5 w-1.5 shrink-0 rounded-full",
              HEALTH_DOT[health]
            )}
          />
          <span className="truncate text-[11px] text-ink-dim">
            {HEALTH_LABEL[health]}
          </span>
        </div>
        <p
          className="mt-1 truncate font-mono text-[10px] text-ink-muted"
          title={SERVER_URL}
        >
          {SERVER_URL}
        </p>
        <p className="font-mono text-[10px] text-ink-muted">
          local · {import.meta.env.MODE}
        </p>
      </div>
    </aside>
  </>
);

/** Collapse control shown in the top bar below the desktop breakpoint. */
export const SidebarToggle: React.FC<{ onClick: () => void }> = ({
  onClick,
}) => (
  <IconButton
    label="Open navigation"
    icon={<PanelLeftClose size={14} />}
    onClick={onClick}
    className="lg:hidden"
  />
);
