import React from "react";
import { cx } from "./cx";

interface PanelProps extends React.HTMLAttributes<HTMLElement> {
  children: React.ReactNode;
  // `raised` lifts a panel that sits on top of another panel.
  tone?: "default" | "raised";
  // Removes the border radius clipping so sticky children can overhang.
  flush?: boolean;
}

/**
 * The single container primitive. Every grouped region on every page is a
 * Panel — there is no second card component.
 */
export const Panel: React.FC<PanelProps> = ({
  children,
  tone = "default",
  flush = false,
  className,
  ...rest
}) => (
  <section
    className={cx(
      "border border-line",
      tone === "raised" ? "bg-surface-raised" : "bg-surface-panel",
      flush ? "" : "rounded-md overflow-hidden",
      className
    )}
    {...rest}
  >
    {children}
  </section>
);

interface PanelHeaderProps {
  title: React.ReactNode;
  // Short line under the title explaining what the panel is for.
  description?: React.ReactNode;
  // Right-aligned controls (buttons, filters, counts).
  actions?: React.ReactNode;
  className?: string;
}

/** Title strip for a Panel, separated by a hairline. */
export const PanelHeader: React.FC<PanelHeaderProps> = ({
  title,
  description,
  actions,
  className,
}) => (
  <div
    className={cx(
      "flex items-center justify-between gap-3 border-b border-line px-3 py-2",
      className
    )}
  >
    <div className="min-w-0">
      <h3 className="truncate text-[12px] font-semibold tracking-wide text-ink">
        {title}
      </h3>
      {description && (
        <p className="mt-0.5 truncate text-[11px] text-ink-muted">
          {description}
        </p>
      )}
    </div>
    {actions && (
      <div className="flex shrink-0 items-center gap-1.5">{actions}</div>
    )}
  </div>
);

interface PanelBodyProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  // `none` is for panels whose body is a table or a full-bleed list.
  padding?: "none" | "tight" | "default";
}

export const PanelBody: React.FC<PanelBodyProps> = ({
  children,
  padding = "default",
  className,
  ...rest
}) => (
  <div
    className={cx(
      padding === "none" ? "" : padding === "tight" ? "p-2" : "p-3",
      className
    )}
    {...rest}
  >
    {children}
  </div>
);

interface SectionProps {
  title: string;
  description?: string;
  children: React.ReactNode;
  // Renders the section collapsed behind a disclosure toggle.
  collapsible?: boolean;
  defaultOpen?: boolean;
}

/**
 * A labelled group of fields *inside* a Panel. Used to break long forms into
 * logical stages rather than one continuous scroll.
 */
export const Section: React.FC<SectionProps> = ({
  title,
  description,
  children,
  collapsible = false,
  defaultOpen = true,
}) => {
  const [open, setOpen] = React.useState(defaultOpen);
  const isOpen = collapsible ? open : true;

  return (
    <section className="border-b border-line last:border-b-0">
      <div className="px-3 py-2">
        {collapsible ? (
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={isOpen}
            className="flex w-full cursor-pointer items-center gap-1.5 text-left"
          >
            <span
              aria-hidden
              className={cx(
                "text-ink-muted transition-transform duration-150",
                isOpen && "rotate-90"
              )}
            >
              ›
            </span>
            <SectionTitle title={title} description={description} />
          </button>
        ) : (
          <SectionTitle title={title} description={description} />
        )}
      </div>
      {isOpen && <div className="px-3 pb-3">{children}</div>}
    </section>
  );
};

const SectionTitle: React.FC<{ title: string; description?: string }> = ({
  title,
  description,
}) => (
  <span className="block min-w-0">
    <span className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-dim">
      {title}
    </span>
    {description && (
      <span className="mt-0.5 block text-[11px] text-ink-muted">
        {description}
      </span>
    )}
  </span>
);

/** Horizontal strip of controls above a table or list. */
export const Toolbar: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className }) => (
  <div
    className={cx(
      "flex flex-wrap items-center gap-2 border-b border-line px-3 py-2",
      className
    )}
  >
    {children}
  </div>
);
