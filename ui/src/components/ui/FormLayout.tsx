import React from "react";
import { cx } from "./cx";

interface FormLayoutProps {
  // The fields. Scrolls on its own so the action bar never leaves the panel.
  children: React.ReactNode;
  onSubmit?: React.FormEventHandler<HTMLFormElement>;
  /**
   * Everything that is not destructive, primary action last: `Cancel` then
   * `Save`, never the other way round.
   */
  actions?: React.ReactNode;
  // Destructive actions only — pinned far left, out of reach of the primary.
  leading?: React.ReactNode;
  // One short line about the form's state, e.g. "Unsaved changes".
  status?: React.ReactNode;
  // `none` when the body is built from `Section`s, which pad themselves.
  padding?: "none" | "default";
  className?: string;
}

/**
 * The detail-form shape, declared once: a scrolling body above a fixed action
 * bar.
 *
 * Every "configure a record and save it" form renders through this, so the
 * primary action is in the same corner on every page. It used to sit
 * bottom-left under the last field on Datasets, Preparation and Pipelines, and
 * bottom-right in a footer on Providers — each of those had its own copy of the
 * button classes, which is how they drifted apart in the first place.
 *
 * Height contract: this fills its parent, so give it a
 * `<Panel className="flex min-h-0 flex-col">` to live in and render it as a
 * direct child — not inside a `PanelBody`, which would put the action bar
 * inside the scroll region. When the form outgrows the panel the body scrolls
 * and the bar stays put.
 *
 * The bar is omitted entirely when there is nothing to put in it, so a
 * read-only record shows fields alone rather than an empty strip.
 */
export const FormLayout: React.FC<FormLayoutProps> = ({
  children,
  onSubmit,
  actions,
  leading,
  status,
  padding = "default",
  className,
}) => (
  <form
    onSubmit={onSubmit}
    className={cx("flex min-h-0 flex-1 flex-col", className)}
  >
    <div
      className={cx(
        "min-h-0 flex-1 overflow-y-auto",
        padding === "default" && "p-3",
      )}
    >
      {children}
    </div>
    {(actions || leading || status) && (
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-line bg-surface-panel px-3 py-2">
        {leading}
        <div className="ml-auto flex items-center gap-1.5">
          {status}
          {actions}
        </div>
      </div>
    )}
  </form>
);
