import React from "react";
import { useFormContext } from "../FormContext";
import { Field, NumberInput } from "../ui";
import StageSection from "./StageSection";
import { finalStageInputLimit, toPositiveInt } from "./pipeline";

// Stage 4. The single control for how many results the *whole* search operation
// returns — available whether or not reranking is on. When reranking is
// disabled the retrieval/fusion ranking is truncated to this count directly;
// when enabled, the reranker cuts its pool to it.
const OutputStage: React.FC = () => {
  const { state, updatePipeline } = useFormContext();
  const { output, reranking } = state.pipeline;
  const cap = finalStageInputLimit(state.pipeline);
  const resultCount = toPositiveInt(output.resultLimit) ?? 0;

  return (
    <StageSection
      index={4}
      title="Output"
      description="How many results the search returns."
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Field
          label="Final results"
          htmlFor="final-results"
          description={`Top ${resultCount} of ${cap} candidates.${
            reranking.enabled ? " Kept after reranking." : ""
          }`}
        >
          <NumberInput
            id="final-results"
            min={1}
            step={1}
            value={output.resultLimit}
            onChange={(e) =>
              updatePipeline((p) => ({
                ...p,
                output: { ...p.output, resultLimit: e.target.value },
              }))
            }
          />
        </Field>
      </div>
    </StageSection>
  );
};

export default OutputStage;
