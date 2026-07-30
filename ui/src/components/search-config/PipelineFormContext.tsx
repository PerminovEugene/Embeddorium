import React, { createContext, useContext } from "react";
import { PipelineConfig } from "./pipeline";

/**
 * The staged search configuration, decoupled from whoever owns it.
 *
 * The stage components used to read the Search page's `FormContext` directly,
 * which quietly made "configure a search" a Search-page-only capability: the
 * Evaluation runs page could not reuse them and grew its own stripped-down
 * `searchMethod` + `topK` form instead — a config that could not express
 * fusion, reranking or per-retriever candidate limits, so a benchmark could
 * never score what interactive search actually does.
 *
 * Narrowing the dependency to just `{ pipeline, updatePipeline }` is what lets
 * both pages render one form. The Search page feeds it from its transient
 * `FormContext`; the Evaluation runs page feeds it from local state seeded by a
 * preset. Neither knows about the other.
 */
export interface PipelineFormValue {
  pipeline: PipelineConfig;
  // Functional update, so two edits in one handler compose instead of the
  // second overwriting the first from a stale snapshot.
  updatePipeline: (fn: (prev: PipelineConfig) => PipelineConfig) => void;
}

const PipelineFormContext = createContext<PipelineFormValue | null>(null);

export const usePipelineForm = (): PipelineFormValue => {
  const value = useContext(PipelineFormContext);
  if (!value) {
    throw new Error(
      "usePipelineForm must be used inside a PipelineFormProvider",
    );
  }
  return value;
};

export const PipelineFormProvider: React.FC<{
  value: PipelineFormValue;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <PipelineFormContext.Provider value={value}>
    {children}
  </PipelineFormContext.Provider>
);
