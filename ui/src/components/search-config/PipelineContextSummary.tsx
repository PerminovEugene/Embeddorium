import React from "react";
import { useFormContext } from "../FormContext";

// Compact, read-only summary of the pipeline run being searched. The primary
// row shows what a user needs to understand the retrieval target (dataset,
// collection, embedding model + dimensions, similarity metric); secondary
// technical details are tucked into a collapsible section. Deliberately no
// ingestion counters ("Chunk 0/0") — they are not actionable here.
const Item: React.FC<{ label: string; value: React.ReactNode; mono?: boolean }> = ({
  label,
  value,
  mono,
}) => (
  <div className="flex min-w-0 flex-col gap-0.5">
    <span className="text-[11px] font-medium text-ink-dim">{label}</span>
    <span
      className={`truncate text-[12px] text-ink ${mono ? "font-mono" : ""}`}
      title={typeof value === "string" ? value : undefined}
    >
      {value || "—"}
    </span>
  </div>
);

const PipelineContextSummary: React.FC = () => {
  const { state } = useFormContext();
  const run = state.selectedRun;

  if (!run) {
    return (
      <div className="rounded-md border border-line bg-surface-panel p-3 text-[12px] text-ink-muted">
        Select a pipeline run above to search its indexed collection.
      </div>
    );
  }

  return (
    <div className="rounded-md border border-line bg-surface-raised/35 p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-0">
        <div className="flex min-w-0 flex-col gap-3 sm:pr-4">
          <Item label="Pipeline" value={run.name} />
          <Item
            label="Embedding"
            value={`${run.embedProvider} / ${run.embedModel}`}
            mono
          />
        </div>
        <div className="flex min-w-0 flex-col gap-3 border-t border-line pt-3 sm:border-t-0 sm:border-l sm:px-4 sm:pt-0">
          <Item label="Dataset" value={run.group} />
          <Item
            label="Dimensions"
            value={run.dimension != null ? String(run.dimension) : "—"}
            mono
          />
        </div>
        <div className="flex min-w-0 flex-col gap-3 border-t border-line pt-3 sm:border-t-0 sm:border-l sm:pl-4 sm:pt-0">
          <Item label="Collection" value={run.collection} mono />
          <Item label="Similarity" value={run.similarity} />
        </div>
      </div>
    </div>
  );
};

export default PipelineContextSummary;
