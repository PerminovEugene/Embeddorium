import { useCallback, useEffect, useState } from "react";
import { SearchQuery, fetchAllSearchQueries } from "../api/evaluation";

/**
 * The reusable Search Query library (saved queries only).
 *
 * A Search Query is an information need independent of any single execution, so
 * the same list backs the Queries tab, the Evaluation builder and the inline
 * "reuse a saved query" pickers. This hook owns just the fetch + refresh; the
 * Queries tab layers create/edit/delete on top and calls `reload` after each.
 *
 * `enabled` gates the fetch so a caller that only conditionally needs the list
 * (e.g. the query picker, shown only in DB-search mode) does not fire a request
 * it will ignore.
 */
export function useSearchQueries(enabled = true) {
  const [queries, setQueries] = useState<SearchQuery[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  // Bumped by `reload` to re-run the fetch effect.
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setLoading(true);
    fetchAllSearchQueries(true)
      .then((data) => {
        if (!active) return;
        setQueries(data);
        setError(null);
      })
      .catch((err) => {
        console.error("Failed to load saved queries:", err);
        if (active) setError("Failed to load saved queries");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [enabled, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  return { queries, loading, error, reload };
}
