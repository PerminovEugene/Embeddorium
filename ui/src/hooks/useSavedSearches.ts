import { useCallback, useEffect, useState } from "react";
import {
  fetchSearch,
  fetchSearchSummaries,
  SearchDetail,
  SearchSummary,
} from "../api/searches";
import { PageQuery } from "../api/pagination";
import { usePagedResource } from "./usePagedResource";

/**
 * Search history: every /search launch saved with "save results" enabled.
 *
 * The Search page's Compare and History tabs both read this list, so the fetch
 * lives at the page level and the tabs receive the result as props.
 *
 * `summaries` is one server-filtered page. `byId` additionally remembers every
 * summary this session has loaded: a search queued for comparison must stay
 * resolvable after the reader searches or pages away from it, and the selection
 * rules (same dataset, same query text) need its fields to do that.
 */
export function useSavedSearches() {
  const [byId, setById] = useState<Record<string, SearchSummary>>({});

  const fetchPage = useCallback(
    async (query: PageQuery, signal: AbortSignal) => {
      const page = await fetchSearchSummaries(query, signal);
      setById((prev) => {
        const next = { ...prev };
        for (const summary of page.items) next[summary.id] = summary;
        return next;
      });
      return page;
    },
    [],
  );

  const paged = usePagedResource<SearchSummary>({
    fetchPage,
    initialSort: "createdAt",
    errorMessage: "Failed to load saved searches",
  });

  return { ...paged, summaries: paged.items, byId };
}

/**
 * Stored results for the given saved searches, cached by id — changing `ids`
 * only fetches the ones not seen before.
 *
 * `ids` must be referentially stable across renders that do not change the
 * selection (state or `useMemo`), otherwise the effect re-runs on every render.
 */
export function useSearchDetails(ids: string[]) {
  const [details, setDetails] = useState<Record<string, SearchDetail>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const missing = ids.filter((id) => !(id in details));
    if (missing.length === 0) return;
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all(missing.map(fetchSearch))
      .then((loaded) => {
        if (!active) return;
        setDetails((prev) => {
          const next = { ...prev };
          for (const d of loaded) next[d.id] = d;
          return next;
        });
      })
      .catch((err) => {
        console.error("Failed to load search results:", err);
        if (active)
          setError(
            err instanceof Error ? err.message : "Failed to load search results",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [ids, details]);

  return { details, loading, error };
}
