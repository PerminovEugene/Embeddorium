// Client half of the backend's shared pagination contract
// (`backend/server/common/pagination.py`).
//
// Every paginated endpoint takes `limit`/`offset` plus an optional `q` filter
// and `sort`/`dir` ordering, and answers with `{items, total, limit, offset}`.
// Filtering and sorting are the server's job: a client that filtered a single
// page locally would hide matches that live on the pages it has not fetched,
// and `total` would describe the table rather than the search.

export type SortDir = "asc" | "desc";

export interface Page<T> {
  items: T[];
  // Rows matching the filter across all pages — not `items.length`.
  total: number;
  limit: number;
  offset: number;
}

export interface PageQuery {
  limit?: number;
  offset?: number;
  q?: string;
  sort?: string | null;
  dir?: SortDir;
}

export const DEFAULT_PAGE_SIZE = 50;

export const PAGE_SIZE_OPTIONS = [25, 50, 100, 200];

/**
 * Serialise a page request, omitting anything the server should default.
 *
 * Empty values are dropped rather than sent blank so that two views showing the
 * same unfiltered list produce the same URL — which is what lets the browser and
 * any HTTP cache treat them as one request.
 */
export function pageSearchParams(query: PageQuery = {}): URLSearchParams {
  const params = new URLSearchParams();
  if (query.limit !== undefined) params.set("limit", String(query.limit));
  if (query.offset) params.set("offset", String(query.offset));
  const needle = query.q?.trim();
  if (needle) params.set("q", needle);
  if (query.sort) {
    params.set("sort", query.sort);
    if (query.dir) params.set("dir", query.dir);
  }
  return params;
}

/** An empty page, for rendering before the first response arrives. */
export function emptyPage<T>(limit = DEFAULT_PAGE_SIZE): Page<T> {
  return { items: [], total: 0, limit, offset: 0 };
}

/**
 * Read every page of a list and return the rows as one array.
 *
 * For the few callers that genuinely need the complete set rather than a page —
 * a `<Select>` of every provider, a command palette that searches all datasets —
 * where showing a truncated list would quietly hide valid choices. Anything
 * rendered as a table should page instead: this walks the whole collection, so
 * it is only appropriate where the set is bounded and small.
 */
export async function collectAllPages<T>(
  fetchPage: (query: PageQuery) => Promise<Page<T>>,
  pageSize = 200,
): Promise<T[]> {
  const items: T[] = [];
  for (;;) {
    const page = await fetchPage({ limit: pageSize, offset: items.length });
    items.push(...page.items);
    // Stop on a short page as well as on the total, so a row deleted mid-walk
    // cannot turn this into an endless loop.
    if (page.items.length === 0 || items.length >= page.total) return items;
  }
}
