import { SERVER_URL } from "../components/consts";
import {
  Dataset,
  DatasetFormValues,
  PrepConfig,
} from "../components/datasets/types";
import {
  collectAllPages,
  Page,
  PageQuery,
  pageSearchParams,
} from "./pagination";

// REST client for the `/datasets` CRUD endpoints. Request/response bodies are
// already camelCase on both sides (see backend `dataset_schemas.py`), so the
// Dataset union maps straight onto the wire format.

const BASE = `${SERVER_URL}/datasets`;
const JSON_HEADERS = { "Content-Type": "application/json" };

// Build the request body (the Dataset union without its server-assigned id)
// from the flat form shape, normalising the web-only fields.
function toPayload(values: DatasetFormValues) {
  return values.sourceType === "web"
    ? {
        name: values.name,
        sourceType: "web" as const,
        url: values.url,
      }
    : {
        name: values.name,
        sourceType: "local" as const,
        paths: values.paths,
      };
}

async function parse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Request failed (${res.status})${detail ? `: ${detail}` : ""}`);
  }
  return res.json() as Promise<T>;
}

export async function fetchDatasets(
  query: PageQuery = {},
  signal?: AbortSignal,
): Promise<Page<Dataset>> {
  return parse<Page<Dataset>>(
    await fetch(`${BASE}?${pageSearchParams(query)}`, { signal }),
  );
}

// For pickers that must offer every dataset (run launcher, command palette,
// evaluation-set builder) rather than a page of them.
export async function fetchAllDatasets(): Promise<Dataset[]> {
  return collectAllPages<Dataset>((query) => fetchDatasets(query));
}

export async function fetchDataset(id: string): Promise<Dataset> {
  return parse<Dataset>(await fetch(`${BASE}/${id}`));
}

export async function createDataset(
  values: DatasetFormValues
): Promise<Dataset> {
  return parse<Dataset>(
    await fetch(BASE, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(toPayload(values)),
    })
  );
}

export async function updateDataset(
  id: string,
  values: DatasetFormValues
): Promise<Dataset> {
  return parse<Dataset>(
    await fetch(`${BASE}/${id}`, {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify(toPayload(values)),
    })
  );
}

export async function deleteDataset(id: string): Promise<void> {
  const res = await fetch(`${BASE}/${id}`, { method: "DELETE" });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Delete failed (${res.status})${detail ? `: ${detail}` : ""}`);
  }
}

// ---- Preparation -------------------------------------------------------
// Preparation is the dataset-owned workflow that turns configured sources into
// canonical parsed documents. Its per-actor settings live on the dataset (not
// on any pipeline), and changing them invalidates the prepared corpus — the
// server resets the dataset to "not_prepared" on every prep-config write.

// The prep-config body is a raw per-actor settings map keyed by the actors'
// snake_case setting keys, so it needs no camel/snake reshaping in either
// direction.
export async function fetchPrepConfig(id: string): Promise<PrepConfig> {
  return parse<PrepConfig>(await fetch(`${BASE}/${id}/prep-config`));
}

// Returns the updated dataset — its preparationStatus will have been reset,
// since a config change makes any previously prepared corpus stale.
export async function updatePrepConfig(
  id: string,
  config: PrepConfig
): Promise<Dataset> {
  return parse<Dataset>(
    await fetch(`${BASE}/${id}/prep-config`, {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify(config),
    })
  );
}

// Start preparation. Returns the dataset flipped to "preparing"; poll the
// dataset (or its targets) to follow progress.
//
// Preparation always resets the previously prepared corpus first. `force`
// confirms that the reset may also delete relevance judgments annotated against
// the old documents — without it the server refuses with a 409 explaining how
// many would be lost.
export async function prepareDataset(
  id: string,
  force = false
): Promise<Dataset> {
  return parse<Dataset>(
    await fetch(`${BASE}/${id}/prepare?force=${force}`, { method: "POST" })
  );
}

// One source's progress through preparation. Mirrors the backend
// DatasetTargetOut — no chunk count, since chunks come from pipeline indexing.
export interface DatasetTarget {
  id: string;
  url: string;
  normalizedUrl: string;
  status: string;
  depth: number;
  skipReason: string | null;
  error: string | null;
  documentId: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  processedAt: string | null;
}

export async function fetchDatasetTargets(
  id: string,
  query: PageQuery = {},
  signal?: AbortSignal,
): Promise<Page<DatasetTarget>> {
  return parse<Page<DatasetTarget>>(
    await fetch(`${BASE}/${id}/targets?${pageSearchParams(query)}`, { signal }),
  );
}
