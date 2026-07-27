import { SearchDetail, SearchResultHit, SearchSummary } from "../../api/searches";

// Pure helpers that turn the selected searches' stored results into the rows
// the comparison table renders. Kept out of the components so the grouping
// logic is testable and the table stays presentational.

export type ComparisonView = "chunks" | "documents" | "ranks";

// A pipeline stage whose ranking can be compared across saved runs. The Search
// Lab lets you inspect not just the final results but each intermediate stage,
// so you can see how fusion and reranking reshape the ranking.
export type SearchStage =
  | "retrieval-vector"
  | "retrieval-keyword"
  | "fusion"
  | "rerank"
  | "final";

export const STAGE_LABELS: Record<SearchStage, string> = {
  "retrieval-vector": "Vector",
  "retrieval-keyword": "Keyword",
  fusion: "Fusion",
  rerank: "Rerank",
  final: "Final",
};

// The stored ranking for one stage of a saved search. `final` falls back to the
// legacy flat `results` when no stage snapshot exists, so pre-staging rows keep
// comparing on their final results.
export function stageHits(
  detail: SearchDetail,
  stage: SearchStage,
): SearchResultHit[] {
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
      return stages?.final ?? detail.results;
  }
}

// Whether a stage produced any ranking in this search (so the UI can disable
// stages that don't apply — e.g. fusion for a non-hybrid run).
export function stageAvailable(detail: SearchDetail, stage: SearchStage): boolean {
  if (stage === "final") return true;
  return stageHits(detail, stage).length > 0;
}

// Stages present in at least one of the selected searches, in pipeline order.
export function availableStages(details: SearchDetail[]): SearchStage[] {
  const order: SearchStage[] = [
    "retrieval-vector",
    "retrieval-keyword",
    "fusion",
    "rerank",
    "final",
  ];
  return order.filter((stage) =>
    details.some((detail) => stageAvailable(detail, stage)),
  );
}

// One hit flattened out of a selected search, carrying enough context to be
// grouped by chunk, by document or by rank.
export interface CombinedHit {
  searchId: string;
  searchName: string;
  // Stable per selected search (selection order); drives the color dot.
  colorIndex: number;
  // Index of the hit in its search's stored results. Results are persisted
  // already sorted by score, so 0 = that search's best hit.
  rank: number;
  score: number | null;
  chunkKey: string;
  chunkText: string;
  documentKey: string;
  documentId: string | null;
  sourceUrl: string | null;
}

// One table row: a chunk plus every search hit that returned it.
export interface ChunkRow {
  chunkKey: string;
  chunkText: string;
  documentKey: string;
  documentId: string | null;
  sourceUrl: string | null;
  // Sorted by rank so the stacked per-search entries read best-first.
  hits: CombinedHit[];
  bestRank: number;
}

export interface DocumentGroup {
  documentKey: string;
  documentId: string | null;
  sourceUrl: string | null;
  rows: ChunkRow[];
}

export interface RankGroup {
  rank: number;
  hits: CombinedHit[];
}

// Display label for a saved search. Run names repeat across launches, so the
// timestamp is appended to keep entries distinguishable.
export function searchLabel(s: SearchSummary): string {
  const name = s.runName || s.pipelineId.slice(0, 8);
  const time = s.createdAt ? new Date(s.createdAt).toLocaleString() : "";
  return time ? `${name} · ${time}` : name;
}

// Short human label for a document: last URL path segment, falling back to
// the hostname, then to a shortened document id.
export function documentLabel(
  sourceUrl: string | null,
  documentId: string | null,
): string {
  if (sourceUrl) {
    try {
      const url = new URL(sourceUrl);
      const segment = url.pathname.split("/").filter(Boolean).pop();
      return segment ?? url.hostname;
    } catch {
      return sourceUrl;
    }
  }
  return documentId ? `document ${documentId.slice(0, 8)}` : "Unknown document";
}

// Identity of a chunk across searches. Searches on the same pipeline run
// return the same chunkId for the same chunk; when chunkId is missing we fall
// back to (document, position) and finally to a per-hit key so unidentifiable
// hits never merge with each other.
function chunkKeyOf(
  hit: { chunkId: string | null; documentId: string | null; chunkIndex: number | null },
  fallback: string,
): string {
  if (hit.chunkId) return hit.chunkId;
  if (hit.documentId != null && hit.chunkIndex != null)
    return `${hit.documentId}#${hit.chunkIndex}`;
  return fallback;
}

export function flattenHits(
  details: SearchDetail[],
  stage: SearchStage = "final",
): CombinedHit[] {
  // When the selection spans several queries ("allow different inputs"), the
  // run name alone no longer identifies a search, so the query is folded into
  // each search's display label.
  const multiQuery = new Set(details.map((d) => d.renderedText)).size > 1;
  return details.flatMap((detail, searchIdx) =>
    stageHits(detail, stage).map((hit, rank) => ({
      searchId: detail.id,
      searchName: multiQuery
        ? `${searchLabel(detail)} · “${detail.renderedText}”`
        : searchLabel(detail),
      colorIndex: searchIdx,
      rank,
      score: hit.score ?? null,
      chunkKey: chunkKeyOf(hit, `${detail.id}:${rank}`),
      chunkText: hit.chunkText ?? "",
      documentKey: hit.sourceUrl ?? hit.documentId ?? "unknown",
      documentId: hit.documentId ?? null,
      sourceUrl: hit.sourceUrl ?? null,
    })),
  );
}

// Deduplicate hits into one row per chunk, best (lowest) rank first.
export function buildChunkRows(hits: CombinedHit[]): ChunkRow[] {
  const byChunk = new Map<string, ChunkRow>();
  for (const hit of hits) {
    const row = byChunk.get(hit.chunkKey);
    if (row) {
      row.hits.push(hit);
      row.bestRank = Math.min(row.bestRank, hit.rank);
    } else {
      byChunk.set(hit.chunkKey, {
        chunkKey: hit.chunkKey,
        chunkText: hit.chunkText,
        documentKey: hit.documentKey,
        documentId: hit.documentId,
        sourceUrl: hit.sourceUrl,
        hits: [hit],
        bestRank: hit.rank,
      });
    }
  }
  const rows = [...byChunk.values()];
  for (const row of rows) row.hits.sort((a, b) => a.rank - b.rank);
  return rows.sort((a, b) => a.bestRank - b.bestRank);
}

// Group chunk rows by their source document, ordered by each document's best
// rank so the most relevant documents come first.
export function buildDocumentGroups(hits: CombinedHit[]): DocumentGroup[] {
  const groups = new Map<string, DocumentGroup>();
  for (const row of buildChunkRows(hits)) {
    const group = groups.get(row.documentKey);
    if (group) {
      group.rows.push(row);
    } else {
      groups.set(row.documentKey, {
        documentKey: row.documentKey,
        documentId: row.documentId,
        sourceUrl: row.sourceUrl,
        rows: [row],
      });
    }
  }
  // buildChunkRows already yields rows best-rank first, so the first row of
  // each group is that document's best hit — group order follows from it.
  return [...groups.values()];
}

// Group hits by rank: all rank-0 hits (one per search), then rank-1, etc.
// Within a rank, hits keep selection order so columns line up across groups.
export function buildRankGroups(hits: CombinedHit[]): RankGroup[] {
  const byRank = new Map<number, RankGroup>();
  for (const hit of hits) {
    const group = byRank.get(hit.rank);
    if (group) {
      group.hits.push(hit);
    } else {
      byRank.set(hit.rank, { rank: hit.rank, hits: [hit] });
    }
  }
  const groups = [...byRank.values()].sort((a, b) => a.rank - b.rank);
  for (const group of groups)
    group.hits.sort((a, b) => a.colorIndex - b.colorIndex);
  return groups;
}
