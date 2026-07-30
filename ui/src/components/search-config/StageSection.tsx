import React from "react";

// A visually distinct, numbered pipeline stage. The number + title make the
// sequential retrieval -> fusion -> reranking -> output structure legible at a
// glance; `actions` hosts a header control (e.g. the reranking on/off switch),
// and `muted` dims a stage that is present but disabled.
/**
 * Position in the *visible* sequence, supplied by the form rather than owned by
 * the stage. Fusion only applies to hybrid retrieval, so a stage that numbered
 * itself produced "1, 3, 4" for a vector search — which reads as a stage having
 * gone missing rather than never having applied.
 */
export interface StageIndexProps {
  index: number;
}

interface StageSectionProps {
  index: number;
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  muted?: boolean;
  children: React.ReactNode;
}

const StageSection: React.FC<StageSectionProps> = ({
  index,
  title,
  description,
  actions,
  muted,
  children,
}) => (
  <section className="min-w-0 overflow-hidden rounded-lg border border-line bg-surface-panel">
    <header className="flex items-center justify-between gap-3 border-b border-line bg-surface-raised/25 px-4 py-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          aria-hidden
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-accent/35 bg-accent/10 text-2xs font-semibold text-accent tabular-nums"
        >
          {index}
        </span>
        <div className="min-w-0">
          <h3 className="type-panel-title truncate text-ink">{title}</h3>
          {description && (
            <p className="type-meta truncate text-ink-muted">{description}</p>
          )}
        </div>
      </div>
      {actions && <div className="shrink-0">{actions}</div>}
    </header>
    <div className={`px-4 py-3 ${muted ? "opacity-70" : ""}`}>{children}</div>
  </section>
);

export default StageSection;
