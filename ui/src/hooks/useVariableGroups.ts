import { useCallback, useEffect, useState } from "react";
import { VariableGroup, fetchAllVariableGroups } from "../api/variableGroups";

/**
 * The saved variable-group library.
 *
 * Loaded once and shared: the search form reads it to offer "load a saved
 * group", and writes back through `reload` after a save or delete.
 *
 * `enabled` gates the fetch so a caller that only conditionally needs the list
 * (e.g. one InputsSection instance) does not fire a request it will ignore.
 */
export function useVariableGroups(enabled = true) {
  const [groups, setGroups] = useState<VariableGroup[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setLoading(true);
    fetchAllVariableGroups()
      .then((data) => {
        if (!active) return;
        setGroups(data);
        setError(null);
      })
      .catch((err) => {
        console.error("Failed to load variable groups:", err);
        if (active) setError("Failed to load variable groups");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [enabled, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  return { groups, loading, error, reload };
}
