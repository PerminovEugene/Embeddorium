import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  DEFAULT_PAGE_SIZE,
  Page,
  PageQuery,
  SortDir,
} from "../api/pagination";

/**
 * Owns one list's paging, filter and sort state, and keeps them in sync with
 * the server.
 *
 * Everything a paginated list needs lives here so tables stay presentational:
 *
 * * the filter is debounced, so typing costs one request rather than one per
 *   keystroke;
 * * changing the filter, sort or page size resets to the first page — staying
 *   on page 7 of a result set that just shrank to two pages shows an empty
 *   table and looks like data loss;
 * * responses are applied only if they belong to the latest request, so a slow
 *   page 1 landing after a fast page 2 cannot overwrite it;
 * * `total` comes from the server, so it counts matches rather than the rows
 *   currently in memory.
 */

export interface PagedResourceOptions<T> {
  /** Fetches one page. Must be stable, or wrapped in `useCallback` by the caller. */
  fetchPage: (query: PageQuery, signal: AbortSignal) => Promise<Page<T>>;
  pageSize?: number;
  initialSort?: string | null;
  initialDir?: SortDir;
  /** Message shown when a request fails. */
  errorMessage?: string;
  /** Skip fetching entirely (e.g. no dataset selected yet). */
  enabled?: boolean;
  /** Debounce for the free-text filter, in ms. */
  debounceMs?: number;
}

export interface PagedResource<T> {
  items: T[];
  /**
   * Patch the rows already on screen, for updates whose result is known without
   * asking the server again — e.g. a poll that refreshes one row's status, or
   * dropping a row the user just deleted. Does not change `total`; call
   * `reload` when the size of the result set changes.
   */
  setItems: React.Dispatch<React.SetStateAction<T[]>>;
  total: number;
  loading: boolean;
  error: string | null;
  /** The value bound to the search box — updates immediately as the user types. */
  query: string;
  setQuery: (next: string) => void;
  sort: string | null;
  dir: SortDir;
  /** Toggles direction when re-selecting the active key, else sorts by the new one. */
  toggleSort: (key: string) => void;
  limit: number;
  setLimit: (next: number) => void;
  offset: number;
  setOffset: (next: number) => void;
  /**
   * Re-runs the current query. `silent` keeps the rows on screen while the
   * request is in flight, for refreshes the reader did not ask for (e.g.
   * re-entering a tab) — replacing a populated table with a skeleton there
   * reads as data loss rather than as an update.
   */
  reload: (options?: { silent?: boolean }) => void;
}

export function usePagedResource<T>({
  fetchPage,
  pageSize = DEFAULT_PAGE_SIZE,
  initialSort = null,
  initialDir = "desc",
  errorMessage = "Failed to load results",
  enabled = true,
  debounceMs = 250,
}: PagedResourceOptions<T>): PagedResource<T> {
  const [items, setItems] = useState<T[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  const [query, setQueryValue] = useState("");
  // The debounced value is what actually goes to the server; `query` stays
  // immediate so the input never feels laggy.
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [sort, setSort] = useState<string | null>(initialSort);
  const [dir, setDir] = useState<SortDir>(initialDir);
  const [limit, setLimitValue] = useState(pageSize);
  const [offset, setOffset] = useState(0);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (query === debouncedQuery) return;
    const timer = setTimeout(() => setDebouncedQuery(query), debounceMs);
    return () => clearTimeout(timer);
  }, [query, debouncedQuery, debounceMs]);

  // Any change to what is being asked for returns the reader to page 1.
  const setQuery = useCallback((next: string) => {
    setQueryValue(next);
    setOffset(0);
  }, []);

  const setLimit = useCallback((next: number) => {
    setLimitValue(next);
    setOffset(0);
  }, []);

  const toggleSort = useCallback((key: string) => {
    setSort((current) => {
      if (current === key) {
        setDir((d) => (d === "asc" ? "desc" : "asc"));
      } else {
        setDir("asc");
      }
      return key;
    });
    setOffset(0);
  }, []);

  // Consumed by the next fetch, then cleared: only the reload that set it is
  // silent, never a page or filter change that happens to follow.
  const silentRef = useRef(false);

  const reload = useCallback((options?: { silent?: boolean }) => {
    if (options?.silent) silentRef.current = true;
    setNonce((n) => n + 1);
  }, []);

  // Tracks the most recent request so a stale response can be discarded even if
  // its abort lost the race.
  const latest = useRef(0);

  useEffect(() => {
    if (!enabled) {
      setItems([]);
      setTotal(0);
      setLoading(false);
      return;
    }
    const requestId = ++latest.current;
    const controller = new AbortController();
    const silent = silentRef.current;
    silentRef.current = false;
    if (!silent) setLoading(true);

    fetchPage({ limit, offset, q: debouncedQuery, sort, dir }, controller.signal)
      .then((page) => {
        if (requestId !== latest.current) return;
        setItems(page.items);
        setTotal(page.total);
        setError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || requestId !== latest.current) return;
        console.error(errorMessage, err);
        setError(err instanceof Error ? err.message : errorMessage);
      })
      .finally(() => {
        if (requestId === latest.current) setLoading(false);
      });

    return () => controller.abort();
  }, [
    fetchPage,
    limit,
    offset,
    debouncedQuery,
    sort,
    dir,
    nonce,
    enabled,
    errorMessage,
  ]);

  // Deleting the last rows of the final page would otherwise strand the reader
  // on an offset past the end, showing an empty table over a non-zero total.
  useEffect(() => {
    if (total > 0 && offset >= total) {
      setOffset(Math.max(0, Math.floor((total - 1) / limit) * limit));
    }
  }, [total, offset, limit]);

  return useMemo(
    () => ({
      items,
      setItems,
      total,
      loading,
      error,
      query,
      setQuery,
      sort,
      dir,
      toggleSort,
      limit,
      setLimit,
      offset,
      setOffset,
      reload,
    }),
    [
      items,
      total,
      loading,
      error,
      query,
      setQuery,
      sort,
      dir,
      toggleSort,
      limit,
      setLimit,
      offset,
      reload,
    ],
  );
}
