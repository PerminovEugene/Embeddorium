import { SERVER_URL } from "../components/consts";

// REST client for a prepared Dataset's canonical parsed documents.
//
// The UI reads documents *only* through this API — never from the server's
// `tmp/datasets/{uuid}/parsed` tree. That is what guarantees the string the
// browser measures selections against is byte-for-byte the string the backend
// treats as canonical, which is what makes annotation offsets valid.

async function parse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Request failed (${res.status})${detail ? `: ${detail}` : ""}`);
  }
  return res.json() as Promise<T>;
}

export interface DatasetDocument {
  id: string;
  sourceUrl: string;
  normalizedUrl: string | null;
  finalUrl: string | null;
  contentType: string | null;
  parserName: string | null;
  parserOutputFormat: string | null;
  textHash: string | null;
  language: string;
  // Canonical length in characters — the same domain offsets live in.
  length: number;
}

export interface DatasetDocumentList {
  items: DatasetDocument[];
  total: number;
  limit: number;
  offset: number;
}

export interface DatasetDocumentContent {
  id: string;
  sourceUrl: string;
  // Canonical text, verbatim. Render without transformation.
  content: string;
  // Canonical offsets of this window, so a partial view still yields absolute
  // offsets for a selection.
  start: number;
  end: number;
  length: number;
  truncated: boolean;
}

export interface DatasetCorpus {
  datasetId: string;
  datasetName: string;
  preparationStatus: string;
  preparationGeneration: number;
  corpusFingerprint: string | null;
  documentCount: number;
}

export async function fetchDatasetCorpus(
  datasetId: string,
): Promise<DatasetCorpus> {
  return parse<DatasetCorpus>(
    await fetch(`${SERVER_URL}/datasets/${datasetId}/corpus`),
  );
}

export async function fetchDatasetDocuments(
  datasetId: string,
  options: { q?: string; limit?: number; offset?: number } = {},
): Promise<DatasetDocumentList> {
  const params = new URLSearchParams();
  if (options.q) params.set("q", options.q);
  params.set("limit", String(options.limit ?? 50));
  params.set("offset", String(options.offset ?? 0));
  return parse<DatasetDocumentList>(
    await fetch(`${SERVER_URL}/datasets/${datasetId}/documents?${params}`),
  );
}

export async function fetchDocumentContent(
  datasetId: string,
  documentId: string,
  range?: { start: number; end: number },
): Promise<DatasetDocumentContent> {
  const params = new URLSearchParams();
  if (range) {
    params.set("start", String(range.start));
    params.set("end", String(range.end));
  }
  const qs = params.toString();
  return parse<DatasetDocumentContent>(
    await fetch(
      `${SERVER_URL}/datasets/${datasetId}/documents/${documentId}/content${
        qs ? `?${qs}` : ""
      }`,
    ),
  );
}
