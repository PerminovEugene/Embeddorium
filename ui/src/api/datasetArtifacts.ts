import { SERVER_URL } from "../components/consts";
import { Page, PageQuery, pageSearchParams } from "./pagination";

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

/**
 * A page of preparation results, plus the outcome tally for the whole
 * (filtered) dataset. The counts come from the server because they describe
 * every matching source, not the fifty rows on this page.
 */
export interface DatasetSourceArtifactPage extends Page<DatasetSourceArtifact> {
  outcomeCounts: Record<DatasetArtifactOutcome, number>;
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

export interface DatasetArtifactQuery extends PageQuery {
  /** Narrow to one preparation outcome. Applied in SQL, before the count. */
  outcome?: DatasetArtifactOutcome | null;
}

export async function fetchDatasetSourceArtifacts(
  datasetId: string,
  { outcome, ...page }: DatasetArtifactQuery = {},
  signal?: AbortSignal,
): Promise<DatasetSourceArtifactPage> {
  const params = pageSearchParams(page);
  if (outcome) params.set("outcome", outcome);
  return parse<DatasetSourceArtifactPage>(
    await fetch(`${BASE}/${datasetId}/source-artifacts?${params}`, { signal }),
  );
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
