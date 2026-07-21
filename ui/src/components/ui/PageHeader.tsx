import React from "react";
import { cx } from "./cx";

interface PageHeaderProps {
  title: string;
  // One line describing what this page does functionally.
  description?: string;
  // Status or scope badge shown beside the title.
  badge?: React.ReactNode;
  // Contextual actions, right-aligned.
  actions?: React.ReactNode;
  // Optional breadcrumb rendered above the title (e.g. back to a parent set).
  breadcrumb?: React.ReactNode;
  /**
   * Page-level tab strip, rendered full width under the title row so the
   * header's bottom rule doubles as the tabs' baseline. Pass a `Tabs` with
   * `className="border-b-0"` — the header already draws that line.
   */
  tabs?: React.ReactNode;
  className?: string;
}

/**
 * Compact page heading. Intentionally small: on a dense workbench the header
 * orients you, it does not deserve a hero band.
 */
export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  description,
  badge,
  actions,
  breadcrumb,
  tabs,
  className,
}) => (
  <header className={cx("border-b border-line", className)}>
    <div
      className={cx(
        "flex flex-wrap items-start justify-between gap-3 px-4 pt-2.5",
        // Without tabs the header owns its bottom padding; with them, the tab
        // strip provides the spacing so the two rows stay compact.
        tabs ? "pb-1.5" : "pb-2.5"
      )}
    >
      <div className="min-w-0">
        {breadcrumb && <div className="mb-0.5">{breadcrumb}</div>}
        <div className="flex items-center gap-2">
          <h1 className="truncate text-[15px] font-semibold text-ink">
            {title}
          </h1>
          {badge}
        </div>
        {description && (
          <p className="mt-0.5 max-w-2xl text-[11px] text-ink-muted">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {actions}
        </div>
      )}
    </div>
    {tabs && <div className="px-3">{tabs}</div>}
  </header>
);
