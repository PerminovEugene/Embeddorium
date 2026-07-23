import React from "react";

// A visually distinct, numbered pipeline stage. The number + title make the
// sequential retrieval -> fusion -> reranking -> output structure legible at a
// glance; `actions` hosts a header control (e.g. the reranking on/off switch),
// and `muted` dims a stage that is present but disabled.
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
  <section className="rounded-lg border border-line bg-surface-panel">
    <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <span
          aria-hidden
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-line text-[11px] font-semibold text-ink-dim tabular-nums"
        >
          {index}
        </span>
        <div className="min-w-0">
          <h3 className="truncate text-[13px] font-semibold text-ink">{title}</h3>
          {description && (
            <p className="truncate text-[11px] text-ink-muted">{description}</p>
          )}
        </div>
      </div>
      {actions && <div className="shrink-0">{actions}</div>}
    </header>
    <div className={`px-4 py-3 ${muted ? "opacity-60" : ""}`}>{children}</div>
  </section>
);

export default StageSection;
