import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchProjection,
  fetchProjectionAlgorithms,
  ProjectionAlgorithm,
  ProjectionRequest,
  ProjectionResponse,
} from "../api/projection";

/**
 * The reduction algorithms this server can actually run.
 *
 * Availability is a server fact (t-SNE needs scikit-learn, UMAP needs
 * umap-learn, and a slim container may have neither), so the UI asks rather
 * than assuming — offering a control that fails only on submit is worse than
 * showing it disabled with the reason.
 */
export function useProjectionAlgorithms() {
  const [algorithms, setAlgorithms] = useState<ProjectionAlgorithm[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchProjectionAlgorithms()
      .then((data) => {
        if (active) setAlgorithms(data);
      })
      .catch((err) => {
        console.error("Failed to load projection algorithms:", err);
        if (active) setError("Failed to load projection algorithms");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return { algorithms, loading, error };
}

/**
 * Runs one projection at a time, on demand.
 *
 * Explicitly *not* an effect keyed on the request: a projection is a
 * user-initiated computation that can take seconds (t-SNE is superlinear in
 * point count), so the caller decides when to spend it. An in-flight request is
 * aborted when a newer one starts, so rapid re-runs can never resolve out of
 * order and paint a stale layout.
 */
export function useProjection() {
  const [data, setData] = useState<ProjectionResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      controllerRef.current?.abort();
    },
    [],
  );

  const run = useCallback(async (request: ProjectionRequest) => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const response = await fetchProjection(request, controller.signal);
      if (controller.signal.aborted) return;
      setData(response);
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error("Projection failed:", err);
      setError(err instanceof Error ? err.message : "Projection failed");
      setData(null);
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  const reset = useCallback(() => {
    controllerRef.current?.abort();
    setData(null);
    setError(null);
    setLoading(false);
  }, []);

  return { data, loading, error, run, reset };
}
