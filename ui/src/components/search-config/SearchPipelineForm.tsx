import React from "react";
import { AlertTriangle } from "lucide-react";
import { usePipelineForm } from "./PipelineFormContext";
import RetrievalStage from "./RetrievalStage";
import FusionStage from "./FusionStage";
import RerankingStage from "./RerankingStage";
import OutputStage from "./OutputStage";
import ExecutionPlan from "./ExecutionPlan";
import { validatePipeline } from "./validation";

// The staged search configuration: four numbered sections (Retrieval, Fusion,
// Reranking, Output) plus the live execution plan. Fusion appears only for
// Hybrid retrieval. Non-blocking warnings (e.g. Union-Only without a reranker)
// surface inline; blocking errors are shown by the run button.
const SearchPipelineForm: React.FC = () => {
  const { pipeline } = usePipelineForm();
  const isHybrid = pipeline.retrieval.mode === "hybrid";
  const { warnings } = validatePipeline(pipeline);

  return (
    <div className="grid min-w-0 grid-cols-1 items-start gap-3 xl:grid-cols-[minmax(0,7fr)_minmax(17rem,3fr)]">
      <div className="flex min-w-0 flex-col gap-3">
        {/* Numbered by position in what is actually shown: Fusion applies only
            to hybrid retrieval, and a sequence that jumped 1 → 3 → 4 read as a
            missing stage rather than an inapplicable one. */}
        <RetrievalStage index={1} />
        {isHybrid && <FusionStage index={2} />}
        <RerankingStage index={isHybrid ? 3 : 2} />
        <OutputStage index={isHybrid ? 4 : 3} />

        {warnings.length > 0 && (
          <div className="flex flex-col gap-1.5 rounded-md border border-warn/40 bg-warn/10 p-2.5">
            {warnings.map((w) => (
              <div
                key={w}
                className="flex items-start gap-2 text-xs text-ink"
              >
                <AlertTriangle size={13} className="mt-px shrink-0 text-warn" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <aside className="min-w-0 xl:sticky xl:top-4">
        <ExecutionPlan />
      </aside>
    </div>
  );
};

export default SearchPipelineForm;
