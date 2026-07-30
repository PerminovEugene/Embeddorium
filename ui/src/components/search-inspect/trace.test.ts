import { describe, expect, it } from "vitest";
import { SearchDetail } from "../../api/searches";
import {
  activeStages,
  buildTraces,
  hasStageSnapshot,
  previousStage,
  rankDelta,
  rerankDegraded,
  rerankError,
  stageSummaries,
} from "./trace";

const hit = (chunkId: string, score: number | null) => ({
  chunkId,
  score,
  documentId: `doc-${chunkId}`,
  chunkIndex: 0,
  chunkText: `text ${chunkId}`,
  sourceUrl: null,
});

const detail = (overrides: Partial<SearchDetail>): SearchDetail =>
  ({
    id: "s1",
    pipelineId: "run-1",
    runName: "run",
    datasetName: "docs",
    renderedText: "q",
    topK: 3,
    searchMethod: "hybrid",
    resultCount: 2,
    createdAt: null,
    results: [],
    ...overrides,
  }) as SearchDetail;

// A hybrid run where BM25 and dense disagree, fusion reconciles them and the
// reranker reorders again — the case the whole trace view exists for.
const hybrid = detail({
  stages: {
    mode: "hybrid",
    retrieval: {
      vector: [hit("a", 0.91), hit("b", 0.72), hit("c", 0.65)],
      // BM25 scores are stored negated (lower is better); "d" is its best hit.
      keyword: [hit("d", -8.2), hit("b", -5.1)],
    },
    fusion: { strategy: "rrf", results: [hit("b", 0.032), hit("a", 0.016), hit("d", 0.016)] },
    reranking: { enabled: true, results: [hit("a", 0.98), hit("b", 0.44)] },
    final: [hit("a", 0.98), hit("b", 0.44)],
    meta: { latencyMs: { retrieval: 12.5, fusion: 0.4, reranking: 210 }, counts: {} },
  },
  results: [hit("a", 0.98), hit("b", 0.44)],
});

describe("activeStages", () => {
  it("lists only the stages that actually ran, in pipeline order", () => {
    expect(activeStages(hybrid)).toEqual([
      "retrieval-vector",
      "retrieval-keyword",
      "fusion",
      "rerank",
      "final",
    ]);
  });

  it("omits fusion and rerank for a plain vector search", () => {
    const vectorOnly = detail({
      stages: {
        mode: "vector",
        retrieval: { vector: [hit("a", 0.9)] },
        final: [hit("a", 0.9)],
      },
      results: [hit("a", 0.9)],
    });
    expect(activeStages(vectorOnly)).toEqual(["retrieval-vector", "final"]);
  });

  it("treats a legacy row with no snapshot as final-only", () => {
    const legacy = detail({ results: [hit("a", 0.9)] });
    expect(activeStages(legacy)).toEqual(["final"]);
    expect(hasStageSnapshot(legacy)).toBe(false);
  });
});

describe("buildTraces", () => {
  const traces = buildTraces(hybrid);
  const byId = Object.fromEntries(traces.map((t) => [t.chunkKey, t]));

  it("keeps one row per distinct candidate across every stage", () => {
    expect(traces.map((t) => t.chunkKey).sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("orders returned results first, then dropped candidates", () => {
    expect(traces.map((t) => t.chunkKey)).toEqual(["a", "b", "d", "c"]);
    expect(byId.a.finalRank).toBe(0);
    expect(byId.c.finalRank).toBeNull();
  });

  it("flips the BM25 sign so every displayed score reads higher-is-better", () => {
    // Stored as -8.2 (best) and -5.1; displayed as 8.2 and 5.1.
    expect(byId.d.entries["retrieval-keyword"]?.score).toBe(8.2);
    expect(byId.b.entries["retrieval-keyword"]?.score).toBe(5.1);
    // Every other stage is passed through untouched.
    expect(byId.a.entries["retrieval-vector"]?.score).toBe(0.91);
  });

  it("records which retrievers found each candidate", () => {
    expect(byId.a.foundByVector).toBe(true);
    expect(byId.a.foundByKeyword).toBe(false);
    expect(byId.d.foundByVector).toBe(false);
    expect(byId.d.foundByKeyword).toBe(true);
  });

  it("leaves a stage entry absent when that stage never saw the chunk", () => {
    expect(byId.c.entries.fusion).toBeUndefined();
    expect(byId.d.entries["retrieval-vector"]).toBeUndefined();
  });
});

describe("rankDelta", () => {
  const byId = Object.fromEntries(
    buildTraces(hybrid).map((t) => [t.chunkKey, t]),
  );

  it("is negative when a chunk climbed", () => {
    // "b" was 2nd in dense retrieval and 1st after fusion.
    expect(rankDelta(byId.b, "retrieval-vector", "fusion")).toBe(-1);
  });

  it("is positive when a chunk dropped", () => {
    expect(rankDelta(byId.a, "retrieval-vector", "fusion")).toBe(1);
  });

  it("is null when the chunk is missing from either stage", () => {
    // "d" entered at fusion, so there is no move to measure — entering a
    // ranking and moving within one are different events.
    expect(rankDelta(byId.d, "retrieval-vector", "fusion")).toBeNull();
  });
});

describe("previousStage", () => {
  const stages = activeStages(hybrid);

  it("compares fusion against dense retrieval, not against BM25", () => {
    // The retrievers run in parallel, so BM25's ranking is not a change to the
    // dense ranking; "would a plain vector search have done better?" is.
    expect(previousStage(stages, "fusion")).toBe("retrieval-vector");
  });

  it("compares rerank against fusion when hybrid, against the retriever otherwise", () => {
    expect(previousStage(stages, "rerank")).toBe("fusion");
    expect(previousStage(["retrieval-vector", "rerank", "final"], "rerank")).toBe(
      "retrieval-vector",
    );
  });

  it("has nothing to compare for the retrievers or the final truncation", () => {
    expect(previousStage(stages, "retrieval-vector")).toBeNull();
    expect(previousStage(stages, "retrieval-keyword")).toBeNull();
    expect(previousStage(stages, "final")).toBeNull();
  });
});

describe("stageSummaries", () => {
  it("reports counts, the fusion strategy and per-stage latency", () => {
    const summaries = stageSummaries(hybrid);
    expect(summaries.map((s) => [s.label, s.count])).toEqual([
      ["Dense", 3],
      ["BM25", 2],
      ["Fusion", 3],
      ["Rerank", 2],
      ["Final", 2],
    ]);
    expect(summaries.find((s) => s.stage === "fusion")?.detail).toBe("rrf");
    // Retrieval is timed as a whole, so both retrievers report that figure
    // rather than a fabricated split.
    expect(summaries[0].latencyMs).toBe(12.5);
    expect(summaries[1].latencyMs).toBe(12.5);
    expect(summaries.find((s) => s.stage === "rerank")?.latencyMs).toBe(210);
  });

  it("marks a degraded rerank stage and leaves the others alone", () => {
    const summaries = stageSummaries(degradedRerank);
    const rerank = summaries.find((s) => s.stage === "rerank");
    expect(rerank?.degraded).toBe(true);
    expect(rerank?.error).toContain("404");
    expect(summaries.filter((s) => s.degraded)).toHaveLength(1);
  });
});

// A reranker that could not be reached: the stage ran, took time, and returned
// the fusion ordering verbatim. The snapshot is indistinguishable from a
// successful rerank apart from this flag — which is the whole point of it.
const degradedRerank = detail({
  stages: {
    mode: "hybrid",
    retrieval: { vector: [hit("a", 0.91), hit("b", 0.72)], keyword: [hit("b", -5.1)] },
    fusion: { strategy: "rrf", results: [hit("b", 0.032), hit("a", 0.016)] },
    reranking: {
      enabled: true,
      degraded: true,
      error: "Cross-encoder request to http://ollama:11434/v1/rerank failed: 404",
      results: [hit("b", 0.032), hit("a", 0.016)],
    },
    final: [hit("b", 0.032), hit("a", 0.016)],
    meta: { latencyMs: { reranking: 3 }, counts: {} },
  },
  results: [hit("b", 0.032), hit("a", 0.016)],
});

describe("rerankDegraded / rerankError", () => {
  it("reports a rerank that fell back to its input ordering", () => {
    expect(rerankDegraded(degradedRerank)).toBe(true);
    expect(rerankError(degradedRerank)).toContain("404");
  });

  it("reports a healthy rerank as healthy", () => {
    expect(rerankDegraded(hybrid)).toBe(false);
    expect(rerankError(hybrid)).toBeNull();
  });

  it("treats a row saved before the flag existed as healthy rather than guessing", () => {
    // "Identical to fusion" is a legitimate cross-encoder verdict, so a missing
    // flag cannot be inferred from the data after the fact.
    const legacy = detail({
      stages: {
        mode: "hybrid",
        reranking: { enabled: true, results: [hit("a", 0.5)] },
        final: [hit("a", 0.5)],
      },
      results: [hit("a", 0.5)],
    });
    expect(rerankDegraded(legacy)).toBe(false);
    expect(rerankError(legacy)).toBeNull();
  });

  it("falls back to a generic reason when the flag is set without a message", () => {
    const noMessage = detail({
      stages: {
        mode: "hybrid",
        reranking: { enabled: true, degraded: true, results: [hit("a", 0.5)] },
        final: [hit("a", 0.5)],
      },
      results: [hit("a", 0.5)],
    });
    expect(rerankError(noMessage)).toMatch(/did not score/);
  });
});
