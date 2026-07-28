import { SERVER_URL } from "../components/consts";
import {
  collectAllPages,
  Page,
  PageQuery,
  pageSearchParams,
} from "./pagination";

// REST client for the evaluation domain: Search Queries, Evaluation Sets,
// Cases, Relevance Judgments and Evaluation Runs.
//
// The domain boundary this client mirrors: a Search Query is a reusable
// information need; an Evaluation Set is a benchmark owned by one prepared
// Dataset; a Relevance Judgment is a character span in a canonical Dataset
// document — never a chunk reference.

const JSON_HEADERS = { "Content-Type": "application/json" };

async function parse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    // FastAPI returns {"detail": "..."} — surface it, since the evaluation
    // service's refusals (stale corpus, incompatible pipeline, referenced
    // query) are written to be read by the user.
    let message = `Request failed (${res.status})`;
    try {
      const parsed = JSON.parse(detail);
      if (parsed?.detail) message = parsed.detail;
    } catch {
      if (detail) message = `${message}: ${detail}`;
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

/* -------------------------------------------------------------- queries -- */

export interface SearchQuery {
  id: string;
  text: string;
  label: string | null;
  isSaved: boolean;
  createdAt: string | null;
  updatedAt: string | null;
  evaluationCaseCount: number;
  searchExecutionCount: number;
}

export async function fetchSearchQueries(
  query: PageQuery = {},
  savedOnly = true,
  signal?: AbortSignal,
): Promise<Page<SearchQuery>> {
  const params = pageSearchParams(query);
  params.set("savedOnly", String(savedOnly));
  return parse<Page<SearchQuery>>(
    await fetch(`${SERVER_URL}/search-queries?${params}`, { signal }),
  );
}

// For the search form's query picker, which offers the whole saved library.
export async function fetchAllSearchQueries(
  savedOnly = true,
): Promise<SearchQuery[]> {
  return collectAllPages<SearchQuery>((query) =>
    fetchSearchQueries(query, savedOnly),
  );
}

export async function createSearchQuery(
  text: string,
  label?: string | null,
): Promise<SearchQuery> {
  return parse<SearchQuery>(
    await fetch(`${SERVER_URL}/search-queries`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ text, label: label ?? null }),
    }),
  );
}

export async function updateSearchQuery(
  id: string,
  text: string,
  label?: string | null,
): Promise<SearchQuery> {
  return parse<SearchQuery>(
    await fetch(`${SERVER_URL}/search-queries/${id}`, {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ text, label: label ?? null }),
    }),
  );
}

export async function deleteSearchQuery(id: string): Promise<void> {
  await parse(await fetch(`${SERVER_URL}/search-queries/${id}`, {
    method: "DELETE",
  }));
}

/* ----------------------------------------------------------------- sets -- */

// "current" -> judgments still match the corpus; "stale" -> the Dataset was
// prepared again and the text changed; "unknown" -> nothing pinned yet.
export type CorpusState = "current" | "stale" | "unknown";

export interface EvaluationSet {
  id: string;
  datasetId: string;
  datasetName: string;
  name: string;
  description: string;
  corpusGeneration: number;
  corpusFingerprint: string | null;
  corpusState: CorpusState;
  caseCount: number;
  annotatedCaseCount: number;
  judgmentCount: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export async function fetchEvaluationSets(
  query: PageQuery = {},
  datasetId?: string,
  signal?: AbortSignal,
): Promise<Page<EvaluationSet>> {
  const params = pageSearchParams(query);
  if (datasetId) params.set("datasetId", datasetId);
  return parse<Page<EvaluationSet>>(
    await fetch(`${SERVER_URL}/evaluation-sets?${params}`, { signal }),
  );
}

// For pickers that must offer every set (run launcher, set switcher).
export async function fetchAllEvaluationSets(
  datasetId?: string,
): Promise<EvaluationSet[]> {
  return collectAllPages<EvaluationSet>((query) =>
    fetchEvaluationSets(query, datasetId),
  );
}

export async function fetchEvaluationSet(id: string): Promise<EvaluationSet> {
  return parse<EvaluationSet>(await fetch(`${SERVER_URL}/evaluation-sets/${id}`));
}

export async function createEvaluationSet(payload: {
  datasetId: string;
  name: string;
  description?: string;
}): Promise<EvaluationSet> {
  return parse<EvaluationSet>(
    await fetch(`${SERVER_URL}/evaluation-sets`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ ...payload, description: payload.description ?? "" }),
    }),
  );
}

export async function duplicateEvaluationSet(
  id: string,
): Promise<EvaluationSet> {
  return parse<EvaluationSet>(
    await fetch(`${SERVER_URL}/evaluation-sets/${id}/duplicate`, {
      method: "POST",
    }),
  );
}

// `force` confirms that deleting the set also deletes its completed runs.
export async function deleteEvaluationSet(
  id: string,
  force = false,
): Promise<void> {
  await parse(
    await fetch(`${SERVER_URL}/evaluation-sets/${id}?force=${force}`, {
      method: "DELETE",
    }),
  );
}

export interface StaleJudgment {
  judgmentId: string;
  reason: string;
  currentText: string;
}

export interface StalenessReport {
  corpusState: CorpusState;
  pinnedFingerprint: string | null;
  currentFingerprint: string | null;
  totalJudgments: number;
  staleJudgments: StaleJudgment[];
  isRunnable: boolean;
}

export async function fetchStaleness(id: string): Promise<StalenessReport> {
  return parse<StalenessReport>(
    await fetch(`${SERVER_URL}/evaluation-sets/${id}/staleness`),
  );
}

// Accept the current corpus as the set's reference. Deliberately explicit —
// it asserts the judgments have been reviewed against the new text.
export async function repinCorpus(id: string): Promise<EvaluationSet> {
  return parse<EvaluationSet>(
    await fetch(`${SERVER_URL}/evaluation-sets/${id}/repin`, { method: "POST" }),
  );
}

/* ------------------------------------------------------ cases + judgments -- */

export type RelevanceGrade = 1 | 2 | 3;

export const GRADE_LABELS: Record<RelevanceGrade, string> = {
  3: "Highly relevant",
  2: "Relevant",
  1: "Partially relevant",
};

export interface Judgment {
  id: string;
  caseId: string | null;
  documentId: string;
  startOffset: number;
  endOffset: number;
  quote: string;
  grade: RelevanceGrade;
  gradeLabel: string;
  note: string;
  structuralPath: string | null;
  createdAt: string | null;
}

export interface EvaluationCase {
  id: string;
  evaluationSetId: string | null;
  queryId: string;
  queryText: string;
  queryLabel: string | null;
  noRelevantPassage: boolean;
  notes: string;
  position: number;
  judgments: Judgment[];
  isAnnotated: boolean;
  createdAt: string | null;
}

export async function fetchCases(setId: string): Promise<EvaluationCase[]> {
  return parse<EvaluationCase[]>(
    await fetch(`${SERVER_URL}/evaluation-sets/${setId}/cases`),
  );
}

// Either reference an existing query (queryId) or create one inline (queryText).
export async function createCase(
  setId: string,
  payload: { queryId?: string; queryText?: string; queryLabel?: string },
): Promise<EvaluationCase> {
  return parse<EvaluationCase>(
    await fetch(`${SERVER_URL}/evaluation-sets/${setId}/cases`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    }),
  );
}

export async function updateCase(
  caseId: string,
  payload: { noRelevantPassage?: boolean; notes?: string },
): Promise<EvaluationCase> {
  return parse<EvaluationCase>(
    await fetch(`${SERVER_URL}/evaluation-cases/${caseId}`, {
      method: "PATCH",
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    }),
  );
}

export async function deleteCase(caseId: string): Promise<void> {
  await parse(
    await fetch(`${SERVER_URL}/evaluation-cases/${caseId}`, { method: "DELETE" }),
  );
}

// `expectedQuote` is the text the user actually selected. The server compares
// it against the canonical slice and rejects a mismatch, so a viewer-side
// offset bug surfaces immediately instead of corrupting the benchmark.
export async function createJudgment(
  caseId: string,
  payload: {
    documentId: string;
    startOffset: number;
    endOffset: number;
    grade: RelevanceGrade;
    note?: string;
    expectedQuote?: string;
  },
): Promise<Judgment> {
  return parse<Judgment>(
    await fetch(`${SERVER_URL}/evaluation-cases/${caseId}/judgments`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    }),
  );
}

export async function updateJudgment(
  judgmentId: string,
  payload: { grade?: RelevanceGrade; note?: string },
): Promise<Judgment> {
  return parse<Judgment>(
    await fetch(`${SERVER_URL}/judgments/${judgmentId}`, {
      method: "PATCH",
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    }),
  );
}

export async function deleteJudgment(judgmentId: string): Promise<void> {
  await parse(
    await fetch(`${SERVER_URL}/judgments/${judgmentId}`, { method: "DELETE" }),
  );
}

/* ----------------------------------------------------------------- runs -- */

export interface MatchDecision {
  matched: boolean;
  judgmentId: string | null;
  overlapChars: number;
  coverage: number;
  grade: number;
  matchedJudgmentIds: string[];
  reason: string;
}

export interface RunResultHit {
  rank: number;
  score: number | null;
  chunkId: string | null;
  documentId: string | null;
  chunkText: string | null;
  sourceUrl: string | null;
  startOffset: number | null;
  endOffset: number | null;
  match: MatchDecision;
}

export interface RunResult {
  id: string;
  pipelineId: string;
  pipelineName: string;
  caseId: string | null;
  queryId: string | null;
  queryText: string;
  results: RunResultHit[];
  metrics: Record<string, number>;
  latencyMs: number | null;
  rerankLatencyMs: number | null;
  resultCount: number;
  error: string | null;
}

export interface PipelineAggregate {
  pipelineName: string;
  operational: {
    meanLatencyMs: number;
    maxLatencyMs: number;
    meanResultCount: number;
    failedQueryCount: number;
  };
  [metric: string]: number | string | PipelineAggregate["operational"];
}

export interface EvaluationRun {
  id: string;
  evaluationSetId: string;
  datasetId: string;
  corpusGeneration: number;
  corpusFingerprint: string | null;
  status: string;
  error: string | null;
  config: {
    pipelines?: { id: string; name: string }[];
    searchConfig?: Record<string, unknown>;
    matchPolicy?: { mode: string; minCoverage: number };
    kValues?: number[];
    caseCount?: number;
    corpusFingerprint?: string | null;
  };
  metrics: Record<string, PipelineAggregate>;
  createdAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  results: RunResult[];
}

export async function fetchRuns(
  setId: string,
  query: PageQuery = {},
  signal?: AbortSignal,
): Promise<Page<EvaluationRun>> {
  return parse<Page<EvaluationRun>>(
    await fetch(
      `${SERVER_URL}/evaluation-sets/${setId}/runs?${pageSearchParams(query)}`,
      { signal },
    ),
  );
}

export async function fetchRun(runId: string): Promise<EvaluationRun> {
  return parse<EvaluationRun>(await fetch(`${SERVER_URL}/evaluation-runs/${runId}`));
}

export async function startRun(
  setId: string,
  payload: {
    pipelineIds: string[];
    searchConfig: Record<string, unknown>;
    matchMode?: string;
    minCoverage?: number;
  },
): Promise<EvaluationRun> {
  return parse<EvaluationRun>(
    await fetch(`${SERVER_URL}/evaluation-sets/${setId}/runs`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    }),
  );
}

export async function deleteRun(runId: string): Promise<void> {
  await parse(
    await fetch(`${SERVER_URL}/evaluation-runs/${runId}`, { method: "DELETE" }),
  );
}

/* ------------------------------------------------------------ candidates -- */

// A suggestion is a canonical Dataset span, not a chunk reference — accepting
// one produces exactly the judgment manual browsing would have produced.
export interface Candidate {
  documentId: string;
  startOffset: number;
  endOffset: number;
  text: string;
  sourceUrl: string | null;
  score: number | null;
  bestRank: number;
  suggestedBy: string[];
}

export async function fetchCandidates(
  setId: string,
  payload: {
    queryText: string;
    pipelineIds: string[];
    searchConfig: Record<string, unknown>;
  },
): Promise<Candidate[]> {
  const body = await parse<{ candidates: Candidate[] }>(
    await fetch(`${SERVER_URL}/evaluation-sets/${setId}/candidates`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(payload),
    }),
  );
  return body.candidates;
}

/* --------------------------------------------------- compatible pipelines -- */

// Pipelines eligible for a run against this set. The compatibility rule (same
// prepared Dataset) lives server-side; the UI just renders the answer, so the
// two can never disagree about what "compatible" means.
export interface CompatiblePipeline {
  id: string;
  name: string;
  status: string;
  selectable: boolean;
}

export async function fetchCompatiblePipelines(
  setId: string,
): Promise<CompatiblePipeline[]> {
  const body = await parse<{ pipelines: CompatiblePipeline[] }>(
    await fetch(`${SERVER_URL}/evaluation-sets/${setId}/pipelines`),
  );
  return body.pipelines;
}
