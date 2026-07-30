import { SERVER_URL } from "../components/consts";

// REST client for the vector-space projection (POST /projection). The server
// reduces the high-dimensional vectors and returns coordinates: a 768-dim
// corpus is megabytes on the wire, while its 2D layout is kilobytes, and the
// reduction itself needs numpy/sklearn anyway.

const BASE = `${SERVER_URL}/projection`;

async function parse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    // FastAPI puts the human-readable message in `detail`; falling back to the
    // raw body keeps non-FastAPI failures (proxies, gateways) legible too.
    const body = await res.text().catch(() => "");
    let detail = body;
    try {
      const parsed = JSON.parse(body);
      if (typeof parsed?.detail === "string") detail = parsed.detail;
    } catch {
      // Not JSON — keep the raw text.
    }
    throw new Error(detail || `Request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

// Which population is laid out around the query and its hits.
export type ProjectionScope = "dataset" | "documents" | "results";

export interface ProjectionAlgorithmParam {
  name: string;
  label: string;
  default: number;
  minimum: number;
  maximum: number;
  step: number;
  description: string;
}

export interface ProjectionAlgorithm {
  id: string;
  label: string;
  description: string;
  // False when the server lacks the optional dependency; the UI disables the
  // option and shows `unavailableReason` rather than letting it fail on submit.
  available: boolean;
  unavailableReason: string | null;
  minPoints: number;
  // Point ceiling, for the algorithms that have one (MDS and Isomap are
  // quadratic); null when the only limit is patience.
  maxPoints: number | null;
  // How the plot labels its axes ("PC1" vs "Dim 1") and whether tick values on
  // them mean anything — a manifold embedding's axes are an arbitrary basis, so
  // numbering them would invite a reading the algorithm cannot support.
  axisPrefix: string;
  metricAxes: boolean;
  // Whether the client may re-run this on every settings change or must wait
  // for an explicit Run. A server fact: it follows from the algorithm's
  // complexity, which the client has no way to know.
  autoRun: boolean;
  params: ProjectionAlgorithmParam[];
}

export interface ProjectionRequest {
  runId: string;
  scope: ProjectionScope;
  algorithm: string;
  dimensions: 2 | 3;
  queries: { id: string; text: string }[];
  chunkIds: string[];
  documentIds: string[];
  backgroundLimit: number;
  params: Record<string, number>;
}

export interface ProjectionPoint {
  id: string;
  kind: "query" | "result" | "context";
  x: number;
  y: number;
  z: number;
  chunkId: string | null;
  documentId: string | null;
  // Source URL of the owning document — what the document legend shows, since a
  // bare UUID names nothing to a reader.
  documentLabel: string | null;
  chunkIndex: number | null;
  rank: number | null;
  score: number | null;
  label: string;
}

export interface ProjectionMeta {
  total: number;
  results: number;
  context: number;
  available: number;
  truncated: boolean;
  durationMs: number;
  algorithmMeta: Record<string, unknown>;
}

export interface ProjectionResponse {
  algorithm: string;
  dimensions: number;
  scope: ProjectionScope;
  points: ProjectionPoint[];
  meta: ProjectionMeta;
}

export async function fetchProjectionAlgorithms(): Promise<
  ProjectionAlgorithm[]
> {
  return parse<ProjectionAlgorithm[]>(await fetch(`${BASE}/algorithms`));
}

export async function fetchProjection(
  request: ProjectionRequest,
  signal?: AbortSignal,
): Promise<ProjectionResponse> {
  return parse<ProjectionResponse>(
    await fetch(BASE, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
      signal,
    }),
  );
}
