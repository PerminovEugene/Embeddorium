import React from "react";
import { cx } from "./cx";

interface TooltipProps {
  // The tooltip text. Also set as `title` so it survives being clipped by an
  // overflow container and stays available to assistive tech.
  label: string;
  children: React.ReactNode;
  side?: "top" | "bottom";
  className?: string;
}

/**
 * Small hover/focus label. Appears on keyboard focus too, so the information
 * is not hover-only.
 *
 * For plain truncated values prefer `CodeValue`, which uses the native
 * tooltip — it can never be clipped by a scroll container.
 */
export const Tooltip: React.FC<TooltipProps> = ({
  label,
  children,
  side = "top",
  className,
}) => (
  <span
    title={label}
    className={cx("group/tip relative inline-flex min-w-0", className)}
  >
    {children}
    <span
      role="tooltip"
      className={cx(
        "pointer-events-none absolute left-1/2 z-40 -translate-x-1/2",
        "rounded-xs border border-line bg-surface-raised px-1.5 py-0.5",
        "text-[10px] whitespace-nowrap text-ink opacity-0",
        "transition-opacity duration-150",
        "group-hover/tip:opacity-100 group-focus-within/tip:opacity-100",
        side === "top" ? "bottom-full mb-1" : "top-full mt-1"
      )}
    >
      {label}
    </span>
  </span>
);
