import { useCallback, useEffect, useState } from "react";
import {
  EvaluationSet,
  createEvaluationSet,
  deleteEvaluationSet,
  duplicateEvaluationSet,
  fetchEvaluationSets,
} from "../api/evaluation";
import { fetchAllDatasets } from "../api/datasets";
import { PageQuery } from "../api/pagination";
import { Dataset } from "../components/datasets/types";
import { usePagedResource } from "./usePagedResource";

export interface NewEvaluationSetValues {
  name: string;
  datasetId: string;
  description: string;
}

/**
 * Data + mutations for the Evaluation Sets landing page.
 *
 * Keeps every fetch out of the component so the page stays presentational and
 * the loading/error states are handled in exactly one place.
 */
export function useEvaluationSets() {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchPage = useCallback(
    (query: PageQuery, signal: AbortSignal) =>
      fetchEvaluationSets(query, undefined, signal),
    [],
  );

  const {
    items: sets,
    total,
    loading,
    error: loadError,
    query,
    setQuery,
    limit,
    setLimit,
    offset,
    setOffset,
    reload,
  } = usePagedResource<EvaluationSet>({
    fetchPage,
    pageSize: 25,
    initialSort: "createdAt",
    errorMessage: "Failed to load evaluation sets",
  });

  // The create form's dataset picker needs every prepared dataset, not a page.
  useEffect(() => {
    let active = true;
    fetchAllDatasets()
      .then((loaded) => {
        if (active) setDatasets(loaded);
      })
      .catch((err: unknown) =>
        console.error("Failed to load datasets:", err),
      );
    return () => {
      active = false;
    };
  }, []);

  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }, []);

  const create = useCallback(
    (values: NewEvaluationSetValues) =>
      run(async () => {
        await createEvaluationSet(values);
        reload();
      }),
    [run, reload],
  );

  const duplicate = useCallback(
    (set: EvaluationSet) =>
      run(async () => {
        await duplicateEvaluationSet(set.id);
        reload();
      }),
    [run, reload],
  );

  /**
   * Delete a set. The service refuses when completed runs would be destroyed
   * alongside it; that refusal is surfaced as `needsForce` so the caller can
   * ask for a second, informed confirmation before calling {@link forceRemove}.
   * Losing run history should never happen on a single click.
   */
  const remove = useCallback(
    async (
      set: EvaluationSet,
    ): Promise<{ needsForce: boolean; message?: string }> => {
      setBusy(true);
      setError(null);
      try {
        await deleteEvaluationSet(set.id);
        reload();
        return { needsForce: false };
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : "Failed to delete the set";
        if (message.includes("evaluation run")) {
          return { needsForce: true, message };
        }
        setError(message);
        return { needsForce: false };
      } finally {
        setBusy(false);
      }
    },
    [reload],
  );

  const forceRemove = useCallback(
    (set: EvaluationSet) =>
      run(async () => {
        await deleteEvaluationSet(set.id, true);
        reload();
      }),
    [run, reload],
  );

  return {
    sets,
    total,
    query,
    setQuery,
    limit,
    setLimit,
    offset,
    setOffset,
    datasets,
    loading,
    busy,
    error: error ?? loadError,
    create,
    duplicate,
    remove,
    forceRemove,
  };
}
