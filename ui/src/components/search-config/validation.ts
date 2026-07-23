// Cross-stage validation for the search pipeline. Pure and framework-free so it
// can gate the run button, drive inline messages, and be unit-tested. Errors
// disable the run; warnings inform without blocking (e.g. Union-Only with no
// reranker still runs, it just has no meaningful cross-retriever order).

import {
  PipelineConfig,
  finalStageInputLimit,
  retrievalInputLimit,
  toPositiveInt,
} from "./pipeline";

export interface PipelineValidation {
  errors: string[];
  warnings: string[];
  canRun: boolean;
}

export function validatePipeline(p: PipelineConfig): PipelineValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const mode = p.retrieval.mode;

  const wantsVector = mode === "vector" || mode === "hybrid";
  const wantsKeyword = mode === "keyword" || mode === "hybrid";

  if (wantsVector && toPositiveInt(p.retrieval.vectorCandidateLimit) === null) {
    errors.push("Vector candidates must be a positive whole number.");
  }
  if (wantsKeyword && toPositiveInt(p.retrieval.keywordCandidateLimit) === null) {
    errors.push("Keyword candidates must be a positive whole number.");
  }

  if (mode === "hybrid") {
    const pool = toPositiveInt(p.fusion.candidateLimit);
    if (pool === null) {
      errors.push("Fusion candidate pool size must be a positive whole number.");
    } else if (pool > retrievalInputLimit(p) && retrievalInputLimit(p) > 0) {
      errors.push(
        `Fusion candidate pool size (${pool}) cannot exceed the combined ` +
          `retriever candidates (${retrievalInputLimit(p)}).`,
      );
    }

    if (p.fusion.strategy === "weighted") {
      const vw = Number(p.fusion.vectorWeight);
      const kw = Number(p.fusion.keywordWeight);
      if (!(vw >= 0) || !(kw >= 0) || vw + kw <= 0) {
        errors.push("Weighted fusion needs at least one non-zero, non-negative weight.");
      }
    }

    if (p.fusion.strategy === "union" && !p.reranking.enabled) {
      warnings.push(
        "Union Only merges candidates without ranking them, so the results have " +
          "no meaningful cross-retriever order. Enable reranking to order them.",
      );
    }
  }

  if (p.reranking.enabled && !p.reranking.providerId) {
    errors.push("Reranking is enabled — select a reranker provider.");
  }

  const resultLimit = toPositiveInt(p.output.resultLimit);
  if (resultLimit === null) {
    errors.push("Final results must be a positive whole number.");
  } else {
    const finalInput = finalStageInputLimit(p);
    if (finalInput > 0 && resultLimit > finalInput) {
      errors.push(
        `Final results (${resultLimit}) cannot exceed the candidates entering ` +
          `the final stage (${finalInput}).`,
      );
    }
  }

  return { errors, warnings, canRun: errors.length === 0 };
}
