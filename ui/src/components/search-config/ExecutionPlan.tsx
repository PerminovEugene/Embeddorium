import React from "react";
import { useFormContext } from "../FormContext";
import { executionPlan } from "./pipeline";

// A compact, live summary of the effective pipeline. Updates as the config
// changes and omits inactive stages, so a user can see at a glance what running
// the search will actually do — both as a labelled breakdown and as a one-line
// compact form (e.g. "50 vector + 50 keyword → RRF 30 → rerank 5").
const ExecutionPlan: React.FC = () => {
  const { state } = useFormContext();
  const plan = executionPlan(state.pipeline);

  return (
    <div className="rounded-lg border border-line bg-surface-app p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-dim">
          Execution plan
        </span>
        <span className="truncate font-mono text-[11px] text-ink-muted" title={plan.compact}>
          {plan.compact}
        </span>
      </div>
      <ul className="flex flex-col gap-1">
        {plan.rows.map((row, i) => (
          <li
            key={`${row.label}-${i}`}
            className="flex items-baseline justify-between gap-3 text-[12px]"
          >
            <span className="text-ink">{row.label}</span>
            <span className="font-mono tabular-nums text-ink-dim">
              {row.count} {row.unit}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};

export default ExecutionPlan;
