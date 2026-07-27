import { useCallback, useEffect, useState } from "react";
import {
  DatasetSourceArtifact,
  fetchAllDatasetSourceArtifacts,
} from "../api/datasetArtifacts";

export function useDatasetArtifacts(datasetId: string) {
  const [items, setItems] = useState<DatasetSourceArtifact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setItems(await fetchAllDatasetSourceArtifacts(datasetId));
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to load source artifacts",
      );
    } finally {
      setLoading(false);
    }
  }, [datasetId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { items, loading, error, reload };
}
