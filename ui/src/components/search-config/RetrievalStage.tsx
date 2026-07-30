import React from "react";
import { ChevronRight } from "lucide-react";
import { usePipelineForm } from "./PipelineFormContext";
import { Field, NumberInput, Select } from "../ui";
import StageSection, { StageIndexProps } from "./StageSection";
import { RetrievalMode } from "./pipeline";

const MODES: { value: RetrievalMode; label: string }[] = [
  { value: "vector", label: "Vector" },
  { value: "keyword", label: "Keyword" },
  { value: "hybrid", label: "Hybrid" },
];

// How candidates are retrieved. The stage number is supplied by the form,
// which knows which stages are actually shown. The mode drives which candidate-count
// fields appear; each count is how many candidates that retriever contributes
// *before* fusion — never the final result count, so it is never called "Top K".
const RetrievalStage: React.FC<StageIndexProps> = ({ index }) => {
  const { pipeline, updatePipeline } = usePipelineForm();
  const { retrieval } = pipeline;
  const showVector = retrieval.mode === "vector" || retrieval.mode === "hybrid";
  const showKeyword = retrieval.mode === "keyword" || retrieval.mode === "hybrid";

  const setMode = (mode: RetrievalMode) =>
    updatePipeline((p) => ({ ...p, retrieval: { ...p.retrieval, mode } }));

  return (
    <StageSection
      index={index}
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

        <details className="group overflow-hidden rounded-md border border-line bg-surface-input text-sm">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 font-medium text-ink-dim transition-colors hover:bg-surface-raised/50 hover:text-ink">
            <ChevronRight
              aria-hidden
              size={13}
              className="shrink-0 transition-transform group-open:rotate-90"
            />
            <span>Advanced retrieval settings</span>
          </summary>
          <p className="border-t border-line px-3 py-2.5 text-xs text-ink-muted">
            No retriever-specific parameters for this collection yet. The distance
            metric and embedding model are fixed by the selected pipeline run.
          </p>
        </details>
      </div>
    </StageSection>
  );
};

export default RetrievalStage;
