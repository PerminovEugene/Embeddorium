import React from "react";
import { Outlet } from "react-router-dom";
import { useHealth } from "../../hooks/useHealth";
import { Sidebar } from "./Sidebar";
import { TopCommandBar } from "./TopCommandBar";
import { CommandPalette } from "./CommandPalette";

/**
 * Application frame: persistent sidebar, global bar, and the routed page.
 *
 * The shell owns exactly two pieces of state — the command palette and the
 * mobile drawer. Page data stays in the pages.
 */
export const AppShell: React.FC = () => {
  const health = useHealth();
  const [paletteOpen, setPaletteOpen] = React.useState(false);
  const [sidebarOpen, setSidebarOpen] = React.useState(false);

  // Global ⌘K / Ctrl+K. Ignored while typing so it can't hijack a text field.
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.metaKey || e.ctrlKey)) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      setPaletteOpen((open) => !open);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="flex h-screen overflow-hidden bg-surface-app">
      <Sidebar
        health={health}
        mobileOpen={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <TopCommandBar
          health={health}
          onOpenSidebar={() => setSidebarOpen(true)}
        />
        {/* The routed page owns its own scrolling so page headers and sticky
            action bars can stay pinned while content moves under them. */}
        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
      />
    </div>
  );
};
