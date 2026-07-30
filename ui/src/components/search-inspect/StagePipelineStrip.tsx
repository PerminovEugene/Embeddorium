import React from "react";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { cx } from "../ui";
import { StageSummary } from "./trace";

/**
 * The executed pipeline as a left-to-right strip: which stages ran, how many
 * candidates each handled, and how long it took.
 *
 * Reads as the header for everything below it — the trace table's columns are
 * these stages, in this order — so a user sees the shape of the pipeline before
 * being asked to read numbers from it.
 *
 * A degraded stage is drawn in `warn` rather than dropped from the strip: it
 * *did* run and its latency is real, it simply passed its input through. Hiding
 * it would misreport the pipeline; showing it unmarked would misreport the
 * result.
 *
 * It stays on one line and scrolls sideways when it must. Order is the whole
 * content of this strip, and a pipeline that wraps onto a second row reads as
 * two pipelines — while also making the panel's height depend on how many
 * stages ran, which the chart below it has to pay for.
 */
const StagePipelineStrip: React.FC<{ summaries: StageSummary[] }> = ({
  summaries,
}) => (
  <div className="flex items-center gap-1.5 overflow-x-auto">
    {summaries.map((summary, index) => (
      <React.Fragment key={summary.stage}>
        {index > 0 && (
          <ChevronRight
            aria-hidden
            size={12}
            className="shrink-0 text-ink-muted"
          />
        )}
        <div
          title={summary.error ?? undefined}
          className={cx(
            "shrink-0 rounded-md border px-2 py-1 whitespace-nowrap",
            summary.degraded
              ? "cursor-help border-warn/40 bg-warn/10"
              : "border-line bg-surface-raised",
          )}
        >
          <div className="flex items-baseline gap-1.5">
            {summary.degraded && (
              <AlertTriangle
                aria-hidden
                size={10}
                className="shrink-0 self-center text-warn"
              />
            )}
            <span
              className={cx(
                "text-xs font-medium",
                summary.degraded ? "text-warn" : "text-ink",
              )}
            >
              {summary.label}
            </span>
            <span
              className={cx(
                "font-mono text-xs tabular-nums",
                summary.degraded ? "text-warn/85" : "text-ink-dim",
              )}
            >
              {summary.count}
            </span>
          </div>
          <div
            className={cx(
              "flex items-baseline gap-1.5 text-2xs",
              summary.degraded ? "text-warn/85" : "text-ink-muted",
            )}
          >
            {summary.degraded && <span>no-op</span>}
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
