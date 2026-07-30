import React from "react";
import { usePipelineForm } from "./PipelineFormContext";
import { Field, NumberInput } from "../ui";
import StageSection, { StageIndexProps } from "./StageSection";
import { finalStageInputLimit, toPositiveInt } from "./pipeline";

// The single control for how many results the *whole* search operation
// returns — available whether or not reranking is on. When reranking is
// disabled the retrieval/fusion ranking is truncated to this count directly;
// when enabled, the reranker cuts its pool to it.
const OutputStage: React.FC<StageIndexProps> = ({ index }) => {
  const { pipeline, updatePipeline } = usePipelineForm();
  const { output, reranking } = pipeline;
  const cap = finalStageInputLimit(pipeline);
  const resultCount = toPositiveInt(output.resultLimit) ?? 0;

  return (
    <StageSection
      index={index}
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
