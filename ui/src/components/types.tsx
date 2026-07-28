import { Similarity } from "./consts";

export interface Variable {
  input: string;
  id: string;
}

export interface VariableGroup {
  variables: Variable[];
  id: string;
  // When this group was loaded from the saved-group library, that library
  // group's id — so an execution can be attributed to it server-side. Cleared
  // the moment any value is edited: the group then no longer matches what is
  // saved, and claiming otherwise would misattribute the search. Mirrors how
  // `Input.queryId` is cleared when its text changes.
  savedGroupId?: string | null;
}

export interface Input {
  text: string;
  id: string;
  // Query rows only. When this row is bound to a saved Search Query, its id —
  // so a DB execution references the query's identity. Cleared the moment the
  // text is edited, at which point the row is a new ad-hoc query.
  queryId?: string | null;
  // Query rows only. Persist this row's text as a reusable Search Query when
  // the search runs (only meaningful for a new, unbound query). DB search lets
  // the server do it as part of recording the execution; manual compare
  // persists nothing, so the form saves the query itself.
  saveQuery?: boolean;
  // Optional label to save the new query under (used with saveQuery).
  queryLabel?: string | null;
}

export interface ValidationErrors {
  embeddingModelName?: string;
  source?: string;
  candidates?: string;
}

export interface Model {
  name: string;
  id: string;
}

export interface FormState {
  sourceVariableGroups: VariableGroup[];
  sourceInputs: Input[];

  candidateVariableGroups: VariableGroup[];
  candidateInputs: Input[];

  models: Model[];
}

export type Match = {
  source_id: string;
  candidate_id: string;

  sourceText: string;
  candidateText: string;
  model: string;
} & Partial<Record<Similarity, number>>;

export type SourceType = "manual" | "db";

// DB-search mode: how a query is matched against the collection — dense
// vectors ("semantic"), lexical BM25 ("keyword"), or both fused via reciprocal
// rank fusion ("hybrid"). Mirrors the backend's configuration.searchMethod.
export type SearchMethod = "semantic" | "keyword" | "hybrid";

// A recorded ingestion pipeline run, as listed by GET /pipeline-runs. Selecting
// one in DB-search mode supplies the collection to search and the embedding
// provider/model the query must be embedded with (so they always match what the
// collection was built with).
export interface PipelineRun {
  id: string;
  name: string;
  group: string;
  sourceType: string;
  collection: string;
  embedProvider: string;
  embedModel: string;
  // The vector size the run's collection was built for (embedding dimensions),
  // shown in the search pipeline context summary. Null when a run predates the
  // field being recorded.
  dimension: number | null;
  similarity: string;
  // Deliberately no chunking fields: the chunk_document snapshot is now a
  // plugin-specific { chunker, settings } blob, and nothing in the search
  // workspace displays it.
  createdAt: string | null;
}

// A nearest-neighbour hit returned by /search (DB source mode), carrying the
// Qdrant score plus the chunk/document "batch info" joined from Postgres.
export interface DbMatch {
  source_id: string;
  queryText: string;
  score: number;
  chunkId: string | null;
  documentId: string | null;
  chunkIndex: number | null;
  group: string | null;
  chunkText: string | null;
  sourceUrl: string | null;
}
