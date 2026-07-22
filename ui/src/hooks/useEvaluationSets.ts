import { useCallback, useEffect, useState } from "react";
import {
  EvaluationSet,
  createEvaluationSet,
  deleteEvaluationSet,
  duplicateEvaluationSet,
  fetchEvaluationSets,
} from "../api/evaluation";
import { fetchDatasets } from "../api/datasets";
import { Dataset } from "../components/datasets/types";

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
  const [sets, setSets] = useState<EvaluationSet[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [loadedSets, loadedDatasets] = await Promise.all([
      fetchEvaluationSets(),
      fetchDatasets(),
    ]);
    setSets(loadedSets);
    setDatasets(loadedDatasets);
  }, []);

  useEffect(() => {
    let active = true;
    load()
      .catch((err: unknown) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to load evaluation sets",
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [load]);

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
        const created = await createEvaluationSet(values);
        setSets((prev) => [created, ...prev]);
      }),
    [run],
  );

  const duplicate = useCallback(
    (set: EvaluationSet) =>
      run(async () => {
        const copy = await duplicateEvaluationSet(set.id);
        setSets((prev) => [copy, ...prev]);
      }),
    [run],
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
        setSets((prev) => prev.filter((s) => s.id !== set.id));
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
    [],
  );

  const forceRemove = useCallback(
    (set: EvaluationSet) =>
      run(async () => {
        await deleteEvaluationSet(set.id, true);
        setSets((prev) => prev.filter((s) => s.id !== set.id));
      }),
    [run],
  );

  return {
    sets,
    datasets,
    loading,
    busy,
    error,
    create,
    duplicate,
    remove,
    forceRemove,
  };
}
