import { useCallback, useEffect, useState } from "react";
import {
  fetchSearch,
  fetchSearchSummaries,
  SearchDetail,
  SearchSummary,
} from "../api/searches";

/**
 * Search history: every /search launch saved with "save results" enabled.
 *
 * The Search page's Compare and History tabs both read this list, so the fetch
 * lives at the page level and the tabs receive the result as props.
 */
export function useSavedSearches() {
  const [summaries, setSummaries] = useState<SearchSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Bumped by `reload` to re-run the fetch effect.
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchSearchSummaries()
      .then((data) => {
        if (!active) return;
        setSummaries(data);
        setError(null);
      })
      .catch((err) => {
        console.error("Failed to load saved searches:", err);
        if (active) setError("Failed to load saved searches");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  return { summaries, loading, error, reload };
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
