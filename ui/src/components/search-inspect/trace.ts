import { SearchDetail, SearchResultHit } from "../../api/searches";

/**
 * Turns one saved search's stage snapshot into a per-chunk trace: for every
 * candidate any retriever produced, what score and rank it held at each stage
 * of the pipeline, and where it ended up.
 *
 * This is the "why is this result here?" view. A ranked list shows the outcome;
 * the trace shows the argument — that a chunk BM25 loved was invisible to the
 * dense retriever, that fusion promoted it on rank agreement alone, and that
 * the cross-encoder then buried it again.
 *
 * Kept free of React so the (fiddly) rank bookkeeping is testable on its own.
 */

export type TraceStage =
  | "retrieval-vector"
  | "retrieval-keyword"
  | "fusion"
  | "rerank"
  | "final";

export const TRACE_STAGE_ORDER: TraceStage[] = [
  "retrieval-vector",
  "retrieval-keyword",
  "fusion",
  "rerank",
  "final",
];

export const TRACE_STAGE_LABELS: Record<TraceStage, string> = {
  "retrieval-vector": "Dense",
  "retrieval-keyword": "BM25",
  fusion: "Fusion",
  rerank: "Rerank",
  final: "Final",
};

export const TRACE_STAGE_DESCRIPTIONS: Record<TraceStage, string> = {
  "retrieval-vector":
    "Cosine similarity from the vector index. Higher is better; comparable across queries.",
  "retrieval-keyword":
    "BM25 lexical score from Postgres, sign-normalised so higher is better. Not comparable to the dense score — different scale entirely.",
  fusion:
    "The two rankings combined. RRF scores come from rank position only, so they say nothing about how relevant a chunk is — only how well the retrievers agreed.",
  rerank:
    "Cross-encoder relevance, computed by reading query and chunk together. This is the only stage that scores the pair directly.",
  final: "What the search returned, after the output limit was applied.",
};

// Stages whose score is a *relevance* signal you can reason about directly,
// as opposed to fusion's rank-derived score. Drives the "what does this number
// mean?" hint next to each column.
export const RELEVANCE_STAGES: TraceStage[] = [
  "retrieval-vector",
  "retrieval-keyword",
  "rerank",
];

export interface StageEntry {
  // 0-based position within that stage's ranking.
  rank: number;
  // Sign-normalised so higher is always better (see `normaliseScore`).
  score: number | null;
}

export interface ChunkTrace {
  chunkKey: string;
  chunkId: string | null;
  documentId: string | null;
  sourceUrl: string | null;
  chunkIndex: number | null;
  chunkText: string;
  entries: Partial<Record<TraceStage, StageEntry>>;
  // Position in the returned results, or null when this candidate was dropped
  // somewhere along the way.
  finalRank: number | null;
  // Best rank the chunk ever held, used to order candidates that never made
  // the final cut.
  bestRank: number;
  // Which retrievers found it at all — the quickest read of "why is this here".
  foundByVector: boolean;
  foundByKeyword: boolean;
}

export interface StageSummary {
  stage: TraceStage;
  label: string;
  count: number;
  latencyMs: number | null;
  // Fusion strategy name, on the fusion stage only.
  detail: string | null;
  // The stage ran but did not do its job — currently only reranking, which
  // falls back to its input ordering when the cross-encoder is unreachable.
  // Its output is then a copy of the previous stage, so it must be labelled as
  // such rather than plotted as a ranking decision nobody made.
  degraded: boolean;
  // Why it degraded, when it did.
  error: string | null;
}

/**
 * Whether the rerank stage silently fell back to its input ordering.
 *
 * Older rows carry no `degraded` flag; they are reported as healthy rather than
 * guessed at, since "identical to fusion" is a legitimate cross-encoder result
 * and cannot be distinguished from a failure after the fact.
 */
export function rerankDegraded(detail: SearchDetail): boolean {
  return detail.stages?.reranking?.degraded === true;
}

/** The reason reranking degraded, or null when it did not. */
export function rerankError(detail: SearchDetail): string | null {
  if (!rerankDegraded(detail)) return null;
  return (
    detail.stages?.reranking?.error ??
    "The cross-encoder did not score this pool, so the retrieval ordering was kept."
  );
}

/**
 * BM25 comes out of Postgres negated (lower is better; see
 * `ChunkRepository.search_bm25`), which makes a table of raw stage scores
 * unreadable — one column would sort backwards from every other. Flip it here,
 * at the display boundary, so every score in the UI reads higher-is-better.
 * The stored data is untouched.
 */
function normaliseScore(stage: TraceStage, score: number | null): number | null {
  if (score === null || score === undefined) return null;
  return stage === "retrieval-keyword" ? -score : score;
}

function hitsFor(detail: SearchDetail, stage: TraceStage): SearchResultHit[] {
  const stages = detail.stages;
  switch (stage) {
    case "retrieval-vector":
      return stages?.retrieval?.vector ?? [];
    case "retrieval-keyword":
      return stages?.retrieval?.keyword ?? [];
    case "fusion":
      return stages?.fusion?.results ?? [];
    case "rerank":
      return stages?.reranking?.results ?? [];
    case "final":
      // Searches saved before staged search existed have no snapshot at all;
      // their flat `results` are the final stage.
      return stages?.final ?? detail.results;
  }
}

// Identity of a chunk across stages. Within one search every stage reports the
// same chunkId, so the fallbacks only matter for older rows where it is absent.
function keyOf(hit: SearchResultHit, fallback: string): string {
  if (hit.chunkId) return hit.chunkId;
  if (hit.documentId != null && hit.chunkIndex != null)
    return `${hit.documentId}#${hit.chunkIndex}`;
  return fallback;
}

/** Stages this search actually ran, in pipeline order. */
export function activeStages(detail: SearchDetail): TraceStage[] {
  return TRACE_STAGE_ORDER.filter(
    (stage) => stage === "final" || hitsFor(detail, stage).length > 0,
  );
}

/** Whether a search carries a stage snapshot at all (vs. legacy flat results). */
export function hasStageSnapshot(detail: SearchDetail): boolean {
  return activeStages(detail).length > 1;
}

/** Per-stage candidate counts and timings, for the pipeline strip. */
export function stageSummaries(detail: SearchDetail): StageSummary[] {
  const latency = detail.stages?.meta?.latencyMs ?? {};
  // The snapshot times retrieval as a whole; both retrievers therefore report
  // the same figure rather than a fabricated split.
  const latencyKey: Record<TraceStage, string> = {
    "retrieval-vector": "retrieval",
    "retrieval-keyword": "retrieval",
    fusion: "fusion",
    rerank: "reranking",
    final: "",
  };
  const degraded = rerankDegraded(detail);
  return activeStages(detail).map((stage) => ({
    stage,
    label: TRACE_STAGE_LABELS[stage],
    count: hitsFor(detail, stage).length,
    latencyMs: latency[latencyKey[stage]] ?? null,
    detail: stage === "fusion" ? (detail.stages?.fusion?.strategy ?? null) : null,
    degraded: stage === "rerank" && degraded,
    error: stage === "rerank" ? rerankError(detail) : null,
  }));
}

/**
 * Build one trace row per distinct candidate, ordered as the pipeline's own
 * verdict: final results first in rank order, then everything that was dropped,
 * best-rank-ever first.
 */
export function buildTraces(detail: SearchDetail): ChunkTrace[] {
  const byKey = new Map<string, ChunkTrace>();
  const stages = activeStages(detail);

  for (const stage of stages) {
    hitsFor(detail, stage).forEach((hit, rank) => {
      const key = keyOf(hit, `${stage}:${rank}`);
      let trace = byKey.get(key);
      if (!trace) {
        trace = {
          chunkKey: key,
          chunkId: hit.chunkId ?? null,
          documentId: hit.documentId ?? null,
          sourceUrl: hit.sourceUrl ?? null,
          chunkIndex: hit.chunkIndex ?? null,
          chunkText: hit.chunkText ?? "",
          entries: {},
          finalRank: null,
          bestRank: rank,
          foundByVector: false,
          foundByKeyword: false,
        };
        byKey.set(key, trace);
      }
      // Stages hydrate from the same chunk row, but a later stage may carry
      // text an earlier placeholder lacked.
      if (!trace.chunkText && hit.chunkText) trace.chunkText = hit.chunkText;
      trace.entries[stage] = { rank, score: normaliseScore(stage, hit.score) };
      trace.bestRank = Math.min(trace.bestRank, rank);
      if (stage === "final") trace.finalRank = rank;
      if (stage === "retrieval-vector") trace.foundByVector = true;
      if (stage === "retrieval-keyword") trace.foundByKeyword = true;
    });
  }

  return [...byKey.values()].sort((a, b) => {
    if (a.finalRank !== null && b.finalRank !== null)
      return a.finalRank - b.finalRank;
    // A returned result always outranks a dropped candidate, however well the
    // dropped one scored in an early stage.
    if (a.finalRank !== null) return -1;
    if (b.finalRank !== null) return 1;
    return a.bestRank - b.bestRank;
  });
}

/**
 * Rank movement between two stages for one chunk: negative means it climbed.
 * Null when the chunk is missing from either stage, since "entered the ranking"
 * and "moved up 4 places" are different events and must not render alike.
 */
export function rankDelta(
  trace: ChunkTrace,
  from: TraceStage,
  to: TraceStage,
): number | null {
  const before = trace.entries[from];
  const after = trace.entries[to];
  if (!before || !after) return null;
  return after.rank - before.rank;
}

/**
 * The stage a given stage's ranking should be compared against — i.e. the one
 * that actually fed it. This is deliberately not "the previous entry in the
 * ordered list": the two retrievers run in *parallel*, so BM25's ranking is
 * not a change to the dense ranking and a delta between them would be
 * meaningless. Fusion is measured against dense retrieval, because "would a
 * plain vector search have done better?" is the question hybrid exists to
 * answer. `final` is a truncation of its input, so its delta is always zero and
 * nothing is compared.
 */
export function previousStage(
  stages: TraceStage[],
  stage: TraceStage,
): TraceStage | null {
  const firstRetriever: TraceStage | null = stages.includes("retrieval-vector")
    ? "retrieval-vector"
    : stages.includes("retrieval-keyword")
      ? "retrieval-keyword"
      : null;

  switch (stage) {
    case "retrieval-vector":
    case "retrieval-keyword":
    case "final":
      return null;
    case "fusion":
      return firstRetriever;
    case "rerank":
      return stages.includes("fusion") ? "fusion" : firstRetriever;
  }
}
