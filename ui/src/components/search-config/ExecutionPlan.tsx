import React from "react";
import {
  FileText,
  GitMerge,
  ListChecks,
  Search,
  Sparkles,
  Workflow,
} from "lucide-react";
import { useFormContext } from "../FormContext";
import { ExecutionPlanRow, executionPlan } from "./pipeline";

const STAGE_META: Record<
  ExecutionPlanRow["kind"],
  { icon: React.ReactNode; description: string }
> = {
  vector: {
    icon: <Search size={13} />,
    description: "Dense similarity over the selected collection.",
  },
  keyword: {
    icon: <FileText size={13} />,
    description: "Lexical BM25 matching over indexed text.",
  },
  fusion: {
    icon: <GitMerge size={13} />,
    description: "Combines and truncates the retrieved rankings.",
  },
  reranking: {
    icon: <Sparkles size={13} />,
    description: "Cross-encoder re-scores the candidate pool.",
  },
  output: {
    icon: <ListChecks size={13} />,
    description: "Ordered matches returned by the search.",
  },
};

// A compact, live summary of the effective pipeline. Updates as the config
// changes and omits inactive stages, so a user can see at a glance what running
// the search will actually do — both as a labelled breakdown and as a one-line
// compact form (e.g. "50 vector + 50 keyword → RRF 30 → top 5").
const ExecutionPlan: React.FC = () => {
  const { state } = useFormContext();
  const plan = executionPlan(state.pipeline);

  return (
    <div className="overflow-hidden rounded-lg border border-line bg-surface-app">
      <div className="flex items-center gap-2 border-b border-line bg-surface-raised/25 px-3 py-2.5">
        <Workflow aria-hidden size={14} className="text-accent" />
        <h3 className="text-[12px] font-semibold text-ink">Execution plan</h3>
      </div>

      <div className="border-b border-line px-3 py-2.5">
        <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
          Pipeline summary
        </span>
        <span
          className="block font-mono text-[11px] leading-relaxed text-ink-dim"
          title={plan.compact}
        >
          {plan.compact}
        </span>
      </div>

      <ol className="px-3 py-3">
        {plan.rows.map((row, i) => (
          <li
            key={`${row.kind}-${i}`}
            className="relative flex min-w-0 gap-2.5 pb-4 last:pb-0"
          >
            {i < plan.rows.length - 1 && (
              <span
                aria-hidden
                className="absolute top-6 bottom-0 left-[11px] w-px bg-line"
              />
            )}
            <span className="relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line bg-surface-raised text-ink-dim">
              {STAGE_META[row.kind].icon}
            </span>
            <span className="min-w-0 flex-1 pt-0.5">
              <span className="flex min-w-0 items-baseline justify-between gap-2">
                <span className="truncate text-[12px] font-medium text-ink">
                  {row.label}
                </span>
                <span className="shrink-0 font-mono text-[10px] tabular-nums text-ink-dim">
                  {row.count} {row.unit}
                </span>
              </span>
              <span className="mt-0.5 block text-[10px] leading-relaxed text-ink-muted">
                {STAGE_META[row.kind].description}
              </span>
            </span>
          </li>
        ))}
      </ol>

      {!state.pipeline.reranking.enabled && (
        <p className="border-t border-line bg-surface-panel/40 px-3 py-2.5 text-[10px] leading-relaxed text-ink-muted">
          Reranking is disabled. Final results are taken directly from the
          retrieval or fused ranking.
        </p>
      )}
    </div>
  );
};

export default ExecutionPlan;
