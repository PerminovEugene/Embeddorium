import React from "react";
import { AlertTriangle } from "lucide-react";
import { useFormContext } from "../FormContext";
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
  const { state } = useFormContext();
  const isHybrid = state.pipeline.retrieval.mode === "hybrid";
  const { warnings } = validatePipeline(state.pipeline);

  return (
    <div className="flex flex-col gap-3">
      <RetrievalStage />
      {isHybrid && <FusionStage />}
      <RerankingStage />
      <OutputStage />

      {warnings.length > 0 && (
        <div className="flex flex-col gap-1.5 rounded-md border border-warn/40 bg-warn/10 p-2.5">
          {warnings.map((w) => (
            <div
              key={w}
              className="flex items-start gap-2 text-[11px] text-ink"
            >
              <AlertTriangle size={13} className="mt-px shrink-0 text-warn" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      <ExecutionPlan />
    </div>
  );
};

export default SearchPipelineForm;
