import { useCallback, useState } from "react";
import { SearchSummary } from "../api/searches";

/**
 * The set of saved searches queued up for comparison.
 *
 * Selection order is meaningful — it assigns each search its color — and the
 * two pieces of state are coupled: turning "allow different inputs" off can
 * invalidate part of an existing selection. They therefore live together, and
 * above the tabs, so the History tab can hand a search to the Compare tab.
 */
export function useSearchSelection(summaries: SearchSummary[]) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [allowDifferentInputs, setAllow] = useState(false);

  // Tightening the rule can leave searches with mismatching queries in the
  // selection; drop everything that no longer matches the anchor's query.
  const setAllowDifferentInputs = useCallback(
    (allow: boolean) => {
      setAllow(allow);
      if (allow) return;
      setSelectedIds((current) => {
        if (current.length < 2) return current;
        const anchor = summaries.find((s) => s.id === current[0]);
        if (!anchor) return current;
        return current.filter(
          (id) =>
            summaries.find((s) => s.id === id)?.renderedText === anchor.renderedText,
        );
      });
    },
    [summaries],
  );

  /**
   * Queue one search for comparison, from outside the picker. Appends when the
   * search is comparable with the current anchor; otherwise the selection
   * restarts around it, since mixing datasets is never valid.
   */
  const selectForComparison = useCallback(
    (id: string) => {
      setSelectedIds((current) => {
        if (current.includes(id)) return current;
        const anchor = summaries.find((s) => s.id === current[0]);
        const search = summaries.find((s) => s.id === id);
        if (!anchor || !search) return [id];
        const comparable =
          search.datasetName === anchor.datasetName &&
          (allowDifferentInputs || search.renderedText === anchor.renderedText);
        return comparable ? [...current, id] : [id];
      });
    },
    [summaries, allowDifferentInputs],
  );

  const clear = useCallback(() => setSelectedIds([]), []);

  return {
    selectedIds,
    setSelectedIds,
    allowDifferentInputs,
    setAllowDifferentInputs,
    selectForComparison,
    clear,
  };
}

export type SearchSelection = ReturnType<typeof useSearchSelection>;
