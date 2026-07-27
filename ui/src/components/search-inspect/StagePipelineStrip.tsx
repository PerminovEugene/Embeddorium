import React from "react";
import { ChevronRight } from "lucide-react";
import { StageSummary } from "./trace";

/**
 * The executed pipeline as a left-to-right strip: which stages ran, how many
 * candidates each handled, and how long it took.
 *
 * Reads as the header for everything below it — the trace table's columns are
 * these stages, in this order — so a user sees the shape of the pipeline before
 * being asked to read numbers from it.
 */
const StagePipelineStrip: React.FC<{ summaries: StageSummary[] }> = ({
  summaries,
}) => (
  <div className="flex flex-wrap items-center gap-1.5">
    {summaries.map((summary, index) => (
      <React.Fragment key={summary.stage}>
        {index > 0 && (
          <ChevronRight
            aria-hidden
            size={12}
            className="shrink-0 text-ink-muted"
          />
        )}
        <div className="rounded-md border border-line bg-surface-raised px-2 py-1">
          <div className="flex items-baseline gap-1.5">
            <span className="text-[11px] font-medium text-ink">
              {summary.label}
            </span>
            <span className="font-mono text-[11px] tabular-nums text-ink-dim">
              {summary.count}
            </span>
          </div>
          <div className="flex items-baseline gap-1.5 text-[10px] text-ink-muted">
            {summary.detail && <span>{summary.detail}</span>}
            {summary.latencyMs !== null && (
              <span className="font-mono tabular-nums">
                {summary.latencyMs.toFixed(0)}ms
              </span>
            )}
          </div>
        </div>
      </React.Fragment>
    ))}
  </div>
);

export default StagePipelineStrip;
