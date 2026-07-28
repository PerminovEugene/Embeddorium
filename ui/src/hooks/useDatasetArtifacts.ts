import { useCallback, useMemo, useState } from "react";
import {
  DatasetArtifactOutcome,
  DatasetSourceArtifact,
  fetchDatasetSourceArtifacts,
} from "../api/datasetArtifacts";
import { Page, PageQuery } from "../api/pagination";
import { usePagedResource } from "./usePagedResource";

export type OutcomeFilter = DatasetArtifactOutcome | "all";

const NO_COUNTS: Record<DatasetArtifactOutcome, number> = {
  prepared: 0,
  filtered_out: 0,
  skipped: 0,
  failed: 0,
  in_progress: 0,
};

/**
 * One page of a dataset's preparation results.
 *
 * A prepared dataset routinely holds tens of thousands of sources, so the page,
 * the text filter and the outcome filter all live on the server. `counts`
 * likewise comes from the response: it tallies every source matching the
 * current search, which is what the badges above the table claim to show — a
 * tally derived from `items` would only ever describe the current page.
 */
export function useDatasetArtifacts(datasetId: string) {
  const [outcome, setOutcomeValue] = useState<OutcomeFilter>("all");
  const [counts, setCounts] =
    useState<Record<DatasetArtifactOutcome, number>>(NO_COUNTS);

  const fetchPage = useCallback(
    async (
      query: PageQuery,
      signal: AbortSignal,
    ): Promise<Page<DatasetSourceArtifact>> => {
      const page = await fetchDatasetSourceArtifacts(
        datasetId,
        { ...query, outcome: outcome === "all" ? null : outcome },
        signal,
      );
      setCounts(page.outcomeCounts ?? NO_COUNTS);
      return page;
    },
    [datasetId, outcome],
  );

  const paged = usePagedResource<DatasetSourceArtifact>({
    fetchPage,
    initialSort: "url",
    initialDir: "asc",
    errorMessage: "Failed to load source artifacts",
  });

  const { setOffset } = paged;
  // Changing the outcome filter changes which rows exist at all, so page 3 of
  // the old filter is meaningless under the new one.
  const setOutcome = useCallback(
    (next: OutcomeFilter) => {
      setOutcomeValue(next);
      setOffset(0);
    },
    [setOffset],
  );

  // Every source regardless of outcome — the "N sources" badge, which should
  // not move when the reader narrows to one outcome.
  const sourceCount = useMemo(
    () => Object.values(counts).reduce((sum, n) => sum + n, 0),
    [counts],
  );

  return { ...paged, outcome, setOutcome, counts, sourceCount };
}
