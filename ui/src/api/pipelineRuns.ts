import { SERVER_URL } from "../components/consts";
import { PipelineStatus } from "../components/ingestion-pipelines/types";
import {
  collectAllPages,
  Page,
  PageQuery,
  pageSearchParams,
} from "./pagination";

// REST client for the pipeline-runs observability surface. Distinct from
// ingestionPipelines.ts (which maps runs onto the heavier IngestionPipeline
// shape for the creation/management flow); this module needs only the summary
// fields and the /documents sub-resource.
//
// A run's unit of progress is a canonical document being chunked and embedded.
// Fetch/parse progress is not here — that belongs to the dataset's preparation
// stage (see fetchDatasetTargets in api/datasets.ts).

const BASE = `${SERVER_URL}/pipeline-runs`;

async function parse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Request failed (${res.status})${detail ? `: ${detail}` : ""}`);
  }
  return res.json() as Promise<T>;
}

// Lightweight run summary — just the fields the Pipeline Runs page needs.
// The backend returns more (dataset, actorConfigs); extra fields are ignored.
export interface PipelineRunSummary {
  id: string;
  name: string | null;
  status: PipelineStatus;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string | null;
  // Run-wide chunk-embedding progress, derived server-side from a live
  // document_chunks aggregate (see ChunkRepository.status_counts_for_pipeline).
  // Only populated by GET /pipeline-runs/{id}; the run list omits them (both
  // default to 0 on the wire).
  chunksEmbedded: number;
  chunksPending: number;
}

// One document's indexing progress, mirroring PipelineRunDocumentOut on the
// server. Field names are camelCase (the backend alias_generator converts).
export interface PipelineRunDocument {
  id: string;
  documentId: string;
  // Source URL of the canonical dataset document being indexed.
  sourceUrl: string;
  status: string;
  error: string | null;
  // Chunks this pipeline produced for the document.
  chunkCount: number;
  createdAt: string | null;
  updatedAt: string | null;
  // Set once the document is fully embedded for this pipeline; null while in
  // flight. (completedAt - createdAt) is its indexing time.
  completedAt: string | null;
}

// The raw backend shape we actually read off the wire (superset of
// PipelineRunSummary — extra keys are silently ignored at runtime).
interface _RawRunOut {
  id: string;
  name?: string | null;
  status: PipelineStatus;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string | null;
  chunksEmbedded?: number;
  chunksPending?: number;
}

function toSummary(raw: _RawRunOut): PipelineRunSummary {
  return {
    id: raw.id,
    name: raw.name ?? null,
    status: raw.status,
    startedAt: raw.startedAt,
    finishedAt: raw.finishedAt,
    createdAt: raw.createdAt,
    chunksEmbedded: raw.chunksEmbedded ?? 0,
    chunksPending: raw.chunksPending ?? 0,
  };
}

// One page of pipeline runs, newest first by default.
export async function fetchPipelineRuns(
  query: PageQuery = {},
  signal?: AbortSignal,
): Promise<Page<PipelineRunSummary>> {
  const page = await parse<Page<_RawRunOut>>(
    await fetch(`${BASE}?${pageSearchParams(query)}`, { signal }),
  );
  return { ...page, items: page.items.map(toSummary) };
}

// For run pickers that must offer every run rather than a page of them.
export async function fetchPipelineRunSummaries(): Promise<PipelineRunSummary[]> {
  return collectAllPages<PipelineRunSummary>((query) =>
    fetchPipelineRuns(query),
  );
}

// Fetch a single run's current info (used for polling status updates).
export async function fetchPipelineRun(id: string): Promise<PipelineRunSummary> {
  const raw = await parse<_RawRunOut>(await fetch(`${BASE}/${id}`));
  return toSummary(raw);
}

// Paginated per-document indexing progress for the given run.
export async function fetchPipelineRunDocuments(
  id: string,
  query: PageQuery = {},
  signal?: AbortSignal,
): Promise<Page<PipelineRunDocument>> {
  return parse<Page<PipelineRunDocument>>(
    await fetch(`${BASE}/${id}/documents?${pageSearchParams(query)}`, {
      signal,
    }),
  );
}
