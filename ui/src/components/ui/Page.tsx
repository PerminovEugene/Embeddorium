import React from "react";
import { PageHeader } from "./PageHeader";
import { cx } from "./cx";

interface PageProps extends React.ComponentProps<typeof PageHeader> {
  children: React.ReactNode;
  /**
   * `workspace` fills the viewport and lets inner panels scroll independently
   * — for canvas-like pages. `document` scrolls the page as a whole, which
   * suits forms and long tables.
   */
  layout?: "document" | "workspace";
  contentClassName?: string;
}

/**
 * Standard page frame: compact header plus a padded content region.
 *
 * Every route renders through this so header placement, padding and scroll
 * behaviour stay identical across the app.
 */
export const Page: React.FC<PageProps> = ({
  children,
  layout = "document",
  contentClassName,
  ...header
}) => (
  <div
    className={cx(
      "flex min-w-0 flex-col",
      layout === "workspace" ? "h-full" : "min-h-full"
    )}
  >
    <PageHeader {...header} />
    <div
      className={cx(
        "min-w-0 flex-1 p-4",
        layout === "workspace" && "min-h-0 overflow-hidden",
        contentClassName
      )}
    >
      {children}
    </div>
  </div>
);
