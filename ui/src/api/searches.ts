import { SERVER_URL } from "../components/consts";
import { Page, PageQuery, pageSearchParams } from "./pagination";

// REST client for the persisted-search history (GET /searches). Every /search
// launch is saved server-side; the comparison page lists those saved searches
// and loads the stored results of the ones the user selects.

const BASE = `${SERVER_URL}/searches`;

async function parse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Request failed (${res.status})${detail ? `: ${detail}` : ""}`);
  }
  return res.json() as Promise<T>;
}

// One saved search launch, without its hits (mirrors SearchSummaryOut).
export interface SearchSummary {
  id: string;
  pipelineId: string;
  runName: string;
  datasetName: string;
  // The text as executed: the query template with its variables already
  // substituted. Immutable — editing the query or the variable group afterwards
  // never rewrites it.
  renderedText: string;
  // The saved variable group whose values were substituted in, when there was
  // one. Null for an untemplated query, an unsaved ad-hoc group, or a group
  // deleted since.
  variableGroupId: string | null;
  variableGroupName: string | null;
  topK: number | null;
  searchMethod: string;
  // The full staged configuration this search ran with, in the shape /search
  // accepts. Lets a client adopt a tuned search's settings verbatim — the
  // Evaluation runs page starts a benchmark from one instead of asking the
  // user to rebuild fusion, reranking and candidate limits by hand.
  searchConfig: Record<string, unknown>;
  resultCount: number;
  createdAt: string | null;
}

// One stored hit, as persisted by the /search endpoint. Hits keep the order
// they were returned in (sorted by score at search time), so a hit's index in
// `results` is its rank within that search.
export interface SearchResultHit {
  score: number | null;
  chunkId: string | null;
  documentId: string | null;
  // Position of the chunk within its source document (not the rank).
  chunkIndex: number | null;
  chunkText: string | null;
  sourceUrl: string | null;
}

// Snapshot of each pipeline stage's ranking, persisted alongside the final
// results so the Search Lab can compare retrieval vs fusion vs reranking.
// Empty `{}` for legacy rows saved before staged search existed — consumers
// fall back to `results` (the final stage) for those.
export interface SearchStages {
  mode?: "vector" | "keyword" | "hybrid";
  retrieval?: {
    vector?: SearchResultHit[];
    keyword?: SearchResultHit[];
  };
  fusion?: {
    strategy?: string;
    results?: SearchResultHit[];
  };
  reranking?: {
    enabled?: boolean;
    // True when the cross-encoder never scored the pool and the stage fell back
    // to its input ordering — a reranked-looking snapshot that was not actually
    // reranked. Absent on rows saved before the backend recorded it.
    degraded?: boolean;
    // Why it degraded, when it did. Safe to show to the user.
    error?: string | null;
    results?: SearchResultHit[];
  };
  final?: SearchResultHit[];
  meta?: {
    latencyMs?: Record<string, number>;
    counts?: Record<string, number>;
  };
}

export interface SearchDetail extends SearchSummary {
  results: SearchResultHit[];
  stages?: SearchStages;
}

// One page of saved searches, newest first by default.
export async function fetchSearchSummaries(
  query: PageQuery = {},
  signal?: AbortSignal,
): Promise<Page<SearchSummary>> {
  return parse<Page<SearchSummary>>(
    await fetch(`${BASE}?${pageSearchParams(query)}`, { signal }),
  );
}

// Load one saved search including its stored results.
export async function fetchSearch(id: string): Promise<SearchDetail> {
  return parse<SearchDetail>(await fetch(`${BASE}/${id}`));
}

// Delete one saved search from history. The reusable Search Query it
// referenced is untouched — only this execution record is removed.
export async function deleteSearch(id: string): Promise<void> {
  const res = await fetch(`${BASE}/${id}`, { method: "DELETE" });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Request failed (${res.status})${detail ? `: ${detail}` : ""}`);
  }
}

// Delete several saved searches at once. There is no bulk endpoint, so the
// deletes fan out in parallel; if any fail, the successful ones still stick and
// the error names how many could not be removed.
export async function deleteSearches(ids: string[]): Promise<void> {
  const results = await Promise.allSettled(ids.map(deleteSearch));
  const failed = results.filter((r) => r.status === "rejected").length;
  if (failed > 0) {
    throw new Error(
      `Failed to delete ${failed} of ${ids.length} search${ids.length === 1 ? "" : "es"}`,
    );
  }
}
