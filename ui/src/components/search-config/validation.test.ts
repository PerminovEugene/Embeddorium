import { describe, it, expect } from "vitest";
import { defaultPipeline, PipelineConfig } from "./pipeline";
import { validatePipeline } from "./validation";

function hybrid(): PipelineConfig {
  const p = defaultPipeline();
  p.retrieval.mode = "hybrid";
  p.retrieval.vectorCandidateLimit = "50";
  p.retrieval.keywordCandidateLimit = "50";
  p.fusion.candidateLimit = "30";
  p.output.resultLimit = "5";
  return p;
}

describe("validatePipeline", () => {
  it("accepts a sensible default vector pipeline", () => {
    const v = validatePipeline(defaultPipeline());
    expect(v.canRun).toBe(true);
    expect(v.errors).toEqual([]);
  });

  it("rejects a non-positive vector candidate limit", () => {
    const p = defaultPipeline();
    p.retrieval.vectorCandidateLimit = "0";
    const v = validatePipeline(p);
    expect(v.canRun).toBe(false);
    expect(v.errors.some((e) => /Vector candidates/.test(e))).toBe(true);
  });

  it("rejects a fusion pool larger than the retriever sum", () => {
    const p = hybrid();
    p.retrieval.vectorCandidateLimit = "10";
    p.retrieval.keywordCandidateLimit = "10";
    p.fusion.candidateLimit = "50";
    const v = validatePipeline(p);
    expect(v.canRun).toBe(false);
    expect(v.errors.some((e) => /Fusion candidate pool/.test(e))).toBe(true);
  });

  it("rejects final results exceeding the final-stage input", () => {
    const p = defaultPipeline();
    p.retrieval.vectorCandidateLimit = "3";
    p.output.resultLimit = "10";
    const v = validatePipeline(p);
    expect(v.canRun).toBe(false);
    expect(v.errors.some((e) => /Final results/.test(e))).toBe(true);
  });

  it("requires a provider when reranking is enabled", () => {
    const p = defaultPipeline();
    p.reranking = { enabled: true, providerId: null };
    const v = validatePipeline(p);
    expect(v.canRun).toBe(false);
    expect(v.errors.some((e) => /reranker provider/.test(e))).toBe(true);
  });

  it("warns (but still runs) for Union-Only without reranking", () => {
    const p = hybrid();
    p.fusion.strategy = "union";
    const v = validatePipeline(p);
    expect(v.canRun).toBe(true);
    expect(v.warnings.some((w) => /Union Only/.test(w))).toBe(true);
  });

  it("drops the Union-Only warning once reranking is enabled", () => {
    const p = hybrid();
    p.fusion.strategy = "union";
    p.reranking = { enabled: true, providerId: "p" };
    const v = validatePipeline(p);
    expect(v.warnings).toEqual([]);
  });

  it("rejects weighted fusion with two zero weights", () => {
    const p = hybrid();
    p.fusion.strategy = "weighted";
    p.fusion.vectorWeight = "0";
    p.fusion.keywordWeight = "0";
    const v = validatePipeline(p);
    expect(v.canRun).toBe(false);
    expect(v.errors.some((e) => /weight/.test(e))).toBe(true);
  });
});
