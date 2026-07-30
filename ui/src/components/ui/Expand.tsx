import React from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { IconButton } from "./Button";
import { cx } from "./cx";

interface ExpandRegionProps {
  expanded: boolean;
  onCollapse: () => void;
  /** Names the surface while it is modal, e.g. "Vector space, full screen". */
  label: string;
  children: React.ReactNode;
}

/**
 * Lets one region of a workspace take the whole viewport and give it back.
 *
 * Charts are why this exists. A plot sharing a screen with three other panels
 * is big enough to answer "roughly where"; the next question always wants every
 * pixel available. So the region itself moves rather than being copied into a
 * dialog: inline this wrapper is `display: contents`, which makes the layout
 * identical to not having it, and expanded it becomes the overlay. Either way
 * the DOM nodes are the same ones, so the chart keeps its camera, its hover
 * state and the user's keyboard focus straight through the switch.
 *
 * Escape collapses. There is no focus trap: the expanded region *is* the panel
 * the user was already working in, with its own controls, and the page it came
 * from is a backdrop rather than something being confirmed against.
 */
export const ExpandRegion: React.FC<ExpandRegionProps> = ({
  expanded,
  onCollapse,
  label,
  children,
}) => {
  React.useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      onCollapse();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [expanded, onCollapse]);

  return (
    <div
      {...(expanded
        ? { role: "dialog", "aria-modal": true, "aria-label": label }
        : {})}
      className={cx(
        expanded
          ? "fixed inset-0 z-40 flex flex-col bg-surface-app p-3"
          : "contents",
      )}
    >
      {children}
    </div>
  );
};

/** The control that drives an `ExpandRegion`, for that region's own header. */
export const ExpandToggle: React.FC<{
  expanded: boolean;
  onToggle: () => void;
}> = ({ expanded, onToggle }) => (
  <IconButton
    size="sm"
    aria-pressed={expanded}
    label={expanded ? "Exit full screen — Esc" : "Full screen"}
    icon={expanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
    onClick={onToggle}
  />
);
