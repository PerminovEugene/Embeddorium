import React from "react";
import { PageHeader } from "./PageHeader";
import { cx } from "./cx";

interface PageProps extends React.ComponentProps<typeof PageHeader> {
  children: React.ReactNode;
  /**
   * How the page divides up its height. Pick by asking what the page *is*:
   *
   * `workspace` — the page is bounded by the viewport and never scrolls as a
   * whole; its panels scroll internally. Correct for anything with two regions
   * that must stay visible at once, which in practice means every
   * `MasterDetail` registry page.
   *
   * `document` — the page is as tall as its content and scrolls in one piece.
   * Correct for a single column you read top to bottom: a long form, a report,
   * a full-width table.
   *
   * The mistake to avoid is a `document` page containing its own scroll region;
   * that is the nested-scrollbar case, and it means the page wanted
   * `workspace`.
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
