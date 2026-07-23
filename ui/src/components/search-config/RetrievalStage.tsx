import React from "react";
import { useFormContext } from "../FormContext";
import { Field, NumberInput, Select } from "../ui";
import StageSection from "./StageSection";
import { RetrievalMode } from "./pipeline";

const MODES: { value: RetrievalMode; label: string }[] = [
  { value: "vector", label: "Vector" },
  { value: "keyword", label: "Keyword" },
  { value: "hybrid", label: "Hybrid" },
];

// Stage 1. How candidates are retrieved. The mode drives which candidate-count
// fields appear; each count is how many candidates that retriever contributes
// *before* fusion — never the final result count, so it is never called "Top K".
const RetrievalStage: React.FC = () => {
  const { state, updatePipeline } = useFormContext();
  const { retrieval } = state.pipeline;
  const showVector = retrieval.mode === "vector" || retrieval.mode === "hybrid";
  const showKeyword = retrieval.mode === "keyword" || retrieval.mode === "hybrid";

  const setMode = (mode: RetrievalMode) =>
    updatePipeline((p) => ({ ...p, retrieval: { ...p.retrieval, mode } }));

  return (
    <StageSection
      index={1}
      title="Retrieval"
      description="How candidates are fetched from the collection."
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field
            label="Retrieval mode"
            htmlFor="retrieval-mode"
            description="Dense vectors, lexical keywords, or both."
          >
            <Select
              id="retrieval-mode"
              options={MODES}
              value={retrieval.mode}
              onChange={(e) => setMode(e.target.value as RetrievalMode)}
            />
          </Field>

          {showVector && (
            <Field
              label="Vector candidates"
              htmlFor="vector-candidates"
              description="Dense hits fetched before fusion."
            >
              <NumberInput
                id="vector-candidates"
                min={1}
                step={1}
                value={retrieval.vectorCandidateLimit}
                onChange={(e) =>
                  updatePipeline((p) => ({
                    ...p,
                    retrieval: {
                      ...p.retrieval,
                      vectorCandidateLimit: e.target.value,
                    },
                  }))
                }
              />
            </Field>
          )}

          {showKeyword && (
            <Field
              label="Keyword candidates"
              htmlFor="keyword-candidates"
              description="BM25 hits fetched before fusion."
            >
              <NumberInput
                id="keyword-candidates"
                min={1}
                step={1}
                value={retrieval.keywordCandidateLimit}
                onChange={(e) =>
                  updatePipeline((p) => ({
                    ...p,
                    retrieval: {
                      ...p.retrieval,
                      keywordCandidateLimit: e.target.value,
                    },
                  }))
                }
              />
            </Field>
          )}
        </div>

        <details className="group text-[12px]">
          <summary className="cursor-pointer list-none font-medium text-ink-muted hover:text-ink">
            <span className="group-open:hidden">Advanced retrieval settings</span>
            <span className="hidden group-open:inline">Hide advanced settings</span>
          </summary>
          <p className="mt-2 text-[11px] text-ink-muted">
            No retriever-specific parameters for this collection yet. The distance
            metric and embedding model are fixed by the selected pipeline run.
          </p>
        </details>
      </div>
    </StageSection>
  );
};

export default RetrievalStage;
