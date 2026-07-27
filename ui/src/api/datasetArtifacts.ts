import { SERVER_URL } from "../components/consts";

const BASE = `${SERVER_URL}/datasets`;

async function parse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `Request failed (${res.status})${detail ? `: ${detail}` : ""}`,
    );
  }
  return res.json() as Promise<T>;
}

export type DatasetArtifactKind = "raw" | "parsed";
export type DatasetArtifactOutcome =
  | "prepared"
  | "filtered_out"
  | "skipped"
  | "failed"
  | "in_progress";

export interface DatasetArtifactRef {
  kind: DatasetArtifactKind;
  // Relative path persisted in Postgres.
  path: string;
  // Filesystem path resolved by the server, including legacy fallback.
  resolvedPath: string;
}

export interface DatasetSourceArtifact {
  id: string;
  sourceUrl: string;
  normalizedUrl: string;
  finalUrl: string | null;
  contentType: string | null;
  status: string;
  outcome: DatasetArtifactOutcome;
  detail: string | null;
  documentId: string | null;
  rawArtifact: DatasetArtifactRef | null;
  parsedArtifact: DatasetArtifactRef | null;
}

export interface DatasetSourceArtifactPage {
  items: DatasetSourceArtifact[];
  total: number;
  limit: number;
  offset: number;
}

export interface DatasetArtifactContent {
  id: string;
  sourceUrl: string;
  kind: DatasetArtifactKind;
  artifact: DatasetArtifactRef;
  content: string;
  start: number;
  end: number;
  length: number;
  truncated: boolean;
}

export async function fetchDatasetSourceArtifacts(
  datasetId: string,
  options: { limit?: number; offset?: number } = {},
): Promise<DatasetSourceArtifactPage> {
  const params = new URLSearchParams({
    limit: String(options.limit ?? 200),
    offset: String(options.offset ?? 0),
  });
  return parse<DatasetSourceArtifactPage>(
    await fetch(`${BASE}/${datasetId}/source-artifacts?${params}`),
  );
}

// Results and the viewer both need the complete preparation set. Page through
// the bounded server API instead of silently stopping after the first page.
export async function fetchAllDatasetSourceArtifacts(
  datasetId: string,
): Promise<DatasetSourceArtifact[]> {
  const items: DatasetSourceArtifact[] = [];
  const pageSize = 200;
  let total = 0;

  do {
    const page = await fetchDatasetSourceArtifacts(datasetId, {
      limit: pageSize,
      offset: items.length,
    });
    items.push(...page.items);
    total = page.total;
    if (page.items.length === 0) break;
  } while (items.length < total);

  return items;
}

// The server caps one response at MAX_CONTENT_CHARS and reports the window it
// actually returned via start/end, so a caller paging a large artifact should
// advance from the returned `end` rather than assuming its requested size.
export async function fetchDatasetArtifactContent(
  datasetId: string,
  targetId: string,
  kind: DatasetArtifactKind,
  window: { start?: number; end?: number } = {},
): Promise<DatasetArtifactContent> {
  const params = new URLSearchParams({ kind });
  if (window.start !== undefined) params.set("start", String(window.start));
  if (window.end !== undefined) params.set("end", String(window.end));
  return parse<DatasetArtifactContent>(
    await fetch(
      `${BASE}/${datasetId}/source-artifacts/${targetId}/content?${params}`,
    ),
  );
}
