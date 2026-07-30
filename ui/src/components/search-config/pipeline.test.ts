import { describe, it, expect } from "vitest";
import {
  defaultPipeline,
  executionPlan,
  finalStageInputLimit,
  fromWireConfig,
  fusedPoolLimit,
  migrateLegacyForm,
  normalizedWeights,
  retrievalInputLimit,
  toWireConfig,
} from "./pipeline";

describe("toWireConfig", () => {
  it("omits fusion for non-hybrid modes", () => {
    const p = defaultPipeline(); // vector mode
    const wire = toWireConfig(p) as Record<string, unknown>;
    expect(wire.fusion).toBeUndefined();
    expect(wire.reranking).toBeUndefined();
    expect(wire.retrieval).toMatchObject({
      mode: "vector",
      vector: { candidateLimit: 50 },
    });
    expect(wire.output).toEqual({ resultLimit: 10 });
  });

  it("includes both retrievers and fusion for hybrid", () => {
    const p = defaultPipeline();
    p.retrieval.mode = "hybrid";
    const wire = toWireConfig(p) as Record<string, unknown>;
    expect(wire.retrieval).toMatchObject({
      mode: "hybrid",
      vector: { candidateLimit: 50 },
      keyword: { candidateLimit: 50 },
    });
    expect(wire.fusion).toMatchObject({
      strategy: "rrf",
      candidateLimit: 30,
      parameters: { rankConstant: 60 },
    });
  });

  it("serializes weighted fusion parameters", () => {
    const p = defaultPipeline();
    p.retrieval.mode = "hybrid";
    p.fusion.strategy = "weighted";
    p.fusion.vectorWeight = "2";
    p.fusion.keywordWeight = "1";
    p.fusion.normalization = "zscore";
    const wire = toWireConfig(p) as Record<string, unknown>;
    expect((wire.fusion as Record<string, unknown>).parameters).toEqual({
      vectorWeight: 2,
      keywordWeight: 1,
      normalization: "zscore",
    });
  });

  it("includes reranking only when enabled", () => {
    const p = defaultPipeline();
    p.reranking = { enabled: true, providerId: "prov-9" };
    const wire = toWireConfig(p) as Record<string, unknown>;
    expect(wire.reranking).toEqual({ enabled: true, providerId: "prov-9" });
  });
});

describe("derived counts", () => {
  it("hybrid retrieval input is the sum of both retrievers", () => {
    const p = defaultPipeline();
    p.retrieval.mode = "hybrid";
    p.retrieval.vectorCandidateLimit = "50";
    p.retrieval.keywordCandidateLimit = "30";
    expect(retrievalInputLimit(p)).toBe(80);
  });

  it("fused pool is capped by the retriever sum", () => {
    const p = defaultPipeline();
    p.retrieval.mode = "hybrid";
    p.retrieval.vectorCandidateLimit = "10";
    p.retrieval.keywordCandidateLimit = "10";
    p.fusion.candidateLimit = "50";
    expect(fusedPoolLimit(p)).toBe(20);
    expect(finalStageInputLimit(p)).toBe(20);
  });

  it("non-hybrid final input is the active retriever's limit", () => {
    const p = defaultPipeline(); // vector, 50
    expect(finalStageInputLimit(p)).toBe(50);
  });
});

describe("normalizedWeights", () => {
  it("renormalizes to sum 1", () => {
    expect(normalizedWeights({ vectorWeight: "3", keywordWeight: "1" })).toEqual({
      vector: 0.75,
      keyword: 0.25,
    });
  });
  it("falls back to even split when both are zero", () => {
    expect(normalizedWeights({ vectorWeight: "0", keywordWeight: "0" })).toEqual({
      vector: 0.5,
      keyword: 0.5,
    });
  });
});

describe("executionPlan", () => {
  it("omits fusion and rerank for a plain vector search", () => {
    const p = defaultPipeline();
    const plan = executionPlan(p);
    expect(plan.rows.map((r) => r.label)).toEqual([
      "Vector search",
      "Final results",
    ]);
    expect(plan.compact).toBe("50 vector → top 10");
  });

  it("describes the full hybrid + rerank pipeline compactly", () => {
    const p = defaultPipeline();
    p.retrieval.mode = "hybrid";
    p.retrieval.vectorCandidateLimit = "50";
    p.retrieval.keywordCandidateLimit = "50";
    p.fusion.candidateLimit = "30";
    p.reranking = { enabled: true, providerId: "p" };
    p.output.resultLimit = "5";
    const plan = executionPlan(p);
    expect(plan.compact).toBe("50 vector + 50 keyword → RRF 30 → top 5");
    expect(plan.rows).toEqual([
      {
        kind: "vector",
        label: "Vector search",
        count: 50,
        unit: "candidates",
      },
      {
        kind: "keyword",
        label: "Keyword search",
        count: 50,
        unit: "candidates",
      },
      {
        kind: "fusion",
        label: "RRF fusion",
        count: 30,
        unit: "candidates",
      },
      {
        kind: "reranking",
        label: "Reranking",
        count: 30,
        unit: "candidates",
      },
      {
        kind: "output",
        label: "Final results",
        count: 5,
        unit: "results",
      },
    ]);
  });
});

describe("migrateLegacyForm", () => {
  it("migrates legacy semantic to vector mode", () => {
    const p = migrateLegacyForm({ searchMethod: "semantic", topK: "7" });
    expect(p.retrieval.mode).toBe("vector");
    expect(p.retrieval.vectorCandidateLimit).toBe("7");
    expect(p.output.resultLimit).toBe("7");
  });

  it("migrates legacy embedding alias to vector mode", () => {
    expect(migrateLegacyForm({ searchMethod: "embedding" }).retrieval.mode).toBe(
      "vector",
    );
  });

  it("migrates legacy bm25/keyword to keyword mode", () => {
    expect(migrateLegacyForm({ searchMethod: "bm25", topK: "4" }).retrieval.mode).toBe(
      "keyword",
    );
  });

  it("migrates legacy hybrid to hybrid + rrf", () => {
    const p = migrateLegacyForm({ searchMethod: "hybrid", topK: "30" });
    expect(p.retrieval.mode).toBe("hybrid");
    expect(p.fusion.strategy).toBe("rrf");
    expect(p.fusion.candidateLimit).toBe("30");
    expect(p.reranking.enabled).toBe(false);
    expect(p.output.resultLimit).toBe("30");
  });

  it("migrates legacy hybrid + reranking, moving rerankerTopK to final results", () => {
    const p = migrateLegacyForm({
      searchMethod: "hybrid",
      topK: "30",
      useReranking: true,
      rerankerProviderId: "prov-1",
      rerankerTopK: "5",
    });
    expect(p.reranking).toEqual({ enabled: true, providerId: "prov-1" });
    expect(p.output.resultLimit).toBe("5");
  });
});

describe("fromWireConfig", () => {
  it("round-trips a config through toWireConfig unchanged", () => {
    // The property the "Start from" presets rest on: adopting a stored config
    // and running it again must execute the same pipeline it described.
    const original = defaultPipeline();
    original.retrieval.mode = "hybrid";
    original.retrieval.vectorCandidateLimit = "80";
    original.retrieval.keywordCandidateLimit = "40";
    original.fusion.strategy = "weighted";
    original.fusion.candidateLimit = "25";
    original.fusion.vectorWeight = "0.7";
    original.fusion.keywordWeight = "0.3";
    original.fusion.normalization = "zscore";
    original.reranking = { enabled: true, providerId: "prov-1" };
    original.output.resultLimit = "5";

    const restored = fromWireConfig(toWireConfig(original));
    expect(toWireConfig(restored)).toEqual(toWireConfig(original));
    expect(restored.retrieval).toEqual(original.retrieval);
    expect(restored.reranking).toEqual(original.reranking);
    expect(restored.output).toEqual(original.output);
  });

  it("keeps a non-hybrid config's fusion defaults, which the wire omits", () => {
    const restored = fromWireConfig(toWireConfig(defaultPipeline()));
    expect(restored.retrieval.mode).toBe("vector");
    expect(restored.fusion).toEqual(defaultPipeline().fusion);
    expect(restored.reranking).toEqual({ enabled: false, providerId: null });
  });

  it("reads the legacy flat shape through the documented migration", () => {
    const restored = fromWireConfig({ searchMethod: "hybrid", topK: 30 });
    expect(restored.retrieval.mode).toBe("hybrid");
    expect(restored.fusion.strategy).toBe("rrf");
    expect(restored.output.resultLimit).toBe("30");
  });

  it("reads the snake_case flat shape persisted by older builds", () => {
    const restored = fromWireConfig({ search_method: "keyword", top_n: 15 });
    expect(restored.retrieval.mode).toBe("keyword");
    expect(restored.retrieval.keywordCandidateLimit).toBe("15");
  });

  it("degrades an unreadable config to defaults instead of throwing", () => {
    // History and presets must keep rendering for a row written by an older
    // build, or hand-edited into an impossible state. Nothing was recorded, so
    // the form's own starting point is the honest thing to show.
    expect(fromWireConfig(null)).toEqual(defaultPipeline());
    expect(fromWireConfig("nonsense")).toEqual(defaultPipeline());
  });

  it("resolves an empty config the way the backend does, not to form defaults", () => {
    // An empty object is not "no config" — it is a config, and the backend
    // resolves it through the same legacy path to DEFAULT_TOP_K. Showing the
    // form's richer defaults instead would display a pipeline that differs
    // from the one the stored run actually executed.
    const restored = fromWireConfig({});
    expect(restored.retrieval.mode).toBe("vector");
    expect(restored.retrieval.vectorCandidateLimit).toBe("10");
    expect(restored.output.resultLimit).toBe("10");
  });

  it("falls back per field, keeping the values that are valid", () => {
    const restored = fromWireConfig({
      retrieval: { mode: "banana", vector: { candidateLimit: -3 } },
      output: { resultLimit: 7 },
    });
    expect(restored.retrieval.mode).toBe("vector");
    expect(restored.retrieval.vectorCandidateLimit).toBe(
      defaultPipeline().retrieval.vectorCandidateLimit,
    );
    expect(restored.output.resultLimit).toBe("7");
  });
});
