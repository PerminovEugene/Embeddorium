import { SERVER_URL } from "../components/consts";
import { PipelineStatus } from "../components/ingestion-pipelines/types";
import { PipelineRun } from "../components/types";
import {
  collectAllPages,
  Page,
  PageQuery,
  pageSearchParams,
} from "./pagination";

// REST client for the pipeline-runs observability surface. Distinct from
// ingestionPipelines.ts (which maps runs onto the heavier IngestionPipeline
// shape for the creation/management flow); this module needs the summary
// fields, the /documents sub-resource, and the flat run view the search run
// picker selects from.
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

// The same rows read for the search run picker, which needs more than the
// summary: the dataset and the actor-config snapshot the run was launched
// with. Top-level keys are camelCase; the nested snapshots are raw model dumps,
// so they stay snake_case.
interface _RawRunConfigOut extends _RawRunOut {
  dataset?: { name?: string; source_type?: string };
  // Vector size of the run's collection, lifted to the top level by the server
  // from the vector_store snapshot.
  dimension?: number | null;
  actorConfigs?: {
    vector_store?: { collection?: string; similarity?: string };
    embed_chunks?: {
      provider?: {
        name?: string;
        provider_type?: string;
        model_name?: string;
        model?: string;
        config?: { model_name?: string };
      };
    };
  };
}

// Flatten a run into the shape the search form carries around: the collection
// to query plus the provider/model the query must be embedded with.
function toRun(raw: _RawRunConfigOut): PipelineRun {
  const vector = raw.actorConfigs?.vector_store ?? {};
  const provider = raw.actorConfigs?.embed_chunks?.provider ?? {};
  return {
    id: raw.id,
    name: raw.name?.trim() || raw.dataset?.name || "(unnamed pipeline)",
    group: raw.dataset?.name ?? "(unnamed dataset)",
    sourceType: raw.dataset?.source_type ?? "",
    collection: vector.collection ?? "",
    embedProvider: provider.name ?? provider.provider_type ?? "",
    embedModel:
      provider.config?.model_name ?? provider.model_name ?? provider.model ?? "",
    dimension: raw.dimension ?? null,
    similarity: vector.similarity ?? "",
    createdAt: raw.createdAt,
  };
}

// Every run that can actually be searched, for the run picker.
//
// Only completed runs have a fully populated vector collection, and the list
// endpoint has no status filter, so the whole (bounded, small) collection is
// walked and filtered here — paging it would hide completed runs that happen
// to fall on a later page.
export async function fetchSearchablePipelineRuns(): Promise<PipelineRun[]> {
  const runs = await collectAllPages<_RawRunConfigOut>(async (query) =>
    parse<Page<_RawRunConfigOut>>(
      await fetch(`${BASE}?${pageSearchParams(query)}`),
    ),
  );
  return runs.filter((run) => run.status === "completed").map(toRun);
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
