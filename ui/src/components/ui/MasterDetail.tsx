import React from "react";
import { cx } from "./cx";

interface MasterDetailProps {
  /**
   * Left column: the registry. A `Panel` holding a "New …" action in its
   * header, a filter, the list, and a `Pagination` footer.
   */
  master: React.ReactNode;
  /**
   * Right column: the selected record, or the create form when nothing is
   * selected. A `Panel` whose header names the selection.
   */
  detail: React.ReactNode;
  className?: string;
}

/**
 * The registry-and-detail page shape, declared once.
 *
 * Every "list on the left, selection on the right" page — Providers, Datasets,
 * Indexing pipelines, Evaluation sets — renders through this, so the column
 * widths, the gap, and the height behaviour cannot drift apart again. Three of
 * those pages previously hand-rolled this grid at three different widths.
 *
 * Height contract: neither column can outgrow the page, so each panel scrolls
 * internally and the page itself never scrolls. That only holds inside
 * `<Page layout="workspace">` — in a `document` page there is no bounded height
 * to divide up.
 *
 * The registry fills the column: it is a list that grows, and its pagination
 * belongs at the bottom of the page. The detail panel instead ends where its
 * content ends, capped at the full height — a short form left several hundred
 * pixels of empty panel below its action bar. Pass the registry a
 * `<Panel className="flex min-h-0 flex-col">` and the detail the same plus
 * `max-h-full`; the panel's own body is what scrolls.
 *
 * Below `lg` the columns stack and the registry gives up its stretch — a
 * full-height list above the detail would push the detail off-screen entirely.
 */
export const MasterDetail: React.FC<MasterDetailProps> = ({
  master,
  detail,
  className,
}) => (
  <div
    className={cx(
      "grid min-h-0 flex-1 grid-cols-1 gap-3",
      "lg:grid-cols-[20rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)]",
      // Pins the row to the page's height. Without it the row is auto-sized,
      // so a detail panel that has stopped stretching (see below) grows the row
      // past the viewport instead of scrolling inside it.
      "lg:grid-rows-[minmax(0,1fr)]",
      className,
    )}
  >
    <div className="grid min-h-0 max-lg:max-h-[var(--scroll-md)]">
      {master}
    </div>
    <div className="grid min-h-0 min-w-0 items-start">{detail}</div>
  </div>
);

/**
 * Vertical frame for a workspace page: an optional banner stack above a
 * `MasterDetail` that takes the remaining height.
 *
 * Exists so pages stop repeating `flex h-full min-h-0 flex-col gap-3` — the
 * incantation that makes the grid below it resolve to a real height.
 */
export const WorkspaceStack: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className }) => (
  <div className={cx("flex h-full min-h-0 flex-col gap-3", className)}>
    {children}
  </div>
);
