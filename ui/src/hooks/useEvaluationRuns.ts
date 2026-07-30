import { useCallback, useEffect, useState } from "react";
import {
  CompatiblePipeline,
  EvaluationRun,
  EvaluationSet,
  StalenessReport,
  deleteRun,
  fetchCompatiblePipelines,
  fetchEvaluationSet,
  fetchRun,
  fetchRuns,
  fetchStaleness,
  startRun,
} from "../api/evaluation";
import { PageQuery } from "../api/pagination";
import { PipelineConfig, toWireConfig } from "../components/search-config/pipeline";
import { usePagedResource } from "./usePagedResource";

/** The scoring policy — how a retrieved chunk is judged against ground truth. */
export interface MatchPolicyValues {
  minCoverage: number;
}

/** Data + mutations for launching and inspecting Evaluation Runs. */
export function useEvaluationRuns(setId: string) {
  const [evaluationSet, setEvaluationSet] = useState<EvaluationSet | null>(null);
  const [staleness, setStaleness] = useState<StalenessReport | null>(null);
  const [pipelines, setPipelines] = useState<CompatiblePipeline[]>([]);
  const [openRun, setOpenRun] = useState<EvaluationRun | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The run list is paged on the server; the set, its staleness and the
  // compatible pipelines are single records that load alongside it.
  const fetchPage = useCallback(
    (query: PageQuery, signal: AbortSignal) => fetchRuns(setId, query, signal),
    [setId],
  );

  const runsPage = usePagedResource<EvaluationRun>({
    fetchPage,
    pageSize: 25,
    initialSort: "createdAt",
    errorMessage: "Failed to load runs",
  });

  const { reload: reloadRuns } = runsPage;

  const load = useCallback(async () => {
    const [loadedSet, loadedStaleness, loadedPipelines] = await Promise.all([
      fetchEvaluationSet(setId),
      fetchStaleness(setId),
      fetchCompatiblePipelines(setId),
    ]);
    setEvaluationSet(loadedSet);
    setStaleness(loadedStaleness);
    setPipelines(loadedPipelines);
    reloadRuns();
  }, [setId, reloadRuns]);

  useEffect(() => {
    let active = true;
    load().catch((err: unknown) => {
      if (active) {
        setError(err instanceof Error ? err.message : "Failed to load runs");
      }
    });
    return () => {
      active = false;
    };
  }, [load]);

  /**
   * Launch a run.
   *
   * The pipeline config goes over the wire in the same staged shape the
   * interactive `/search` endpoint takes, because the runner executes each
   * query through that exact code path. Sending a reduced config here would
   * mean the benchmark scored a retrieval setup the user cannot actually ship.
   */
  const launch = useCallback(
    async (
      pipelineIds: string[],
      pipeline: PipelineConfig,
      policy: MatchPolicyValues,
    ) => {
      setBusy(true);
      setError(null);
      try {
        const run = await startRun(setId, {
          pipelineIds,
          searchConfig: toWireConfig(pipeline),
          minCoverage: policy.minCoverage,
        });
        setOpenRun(run);
        await load();
        return run;
      } catch (err: unknown) {
        setError(
          err instanceof Error ? err.message : "The evaluation run failed",
        );
        return null;
      } finally {
        setBusy(false);
      }
    },
    [setId, load],
  );

  const open = useCallback(async (runId: string) => {
    setBusy(true);
    setError(null);
    try {
      setOpenRun(await fetchRun(runId));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load the run");
    } finally {
      setBusy(false);
    }
  }, []);

  const closeRun = useCallback(() => setOpenRun(null), []);

  const remove = useCallback(
    async (runId: string) => {
      setBusy(true);
      setError(null);
      try {
        await deleteRun(runId);
        setOpenRun((current) => (current?.id === runId ? null : current));
        await load();
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Failed to delete the run");
      } finally {
        setBusy(false);
      }
    },
    [load],
  );

  return {
    evaluationSet,
    staleness,
    pipelines,
    runs: runsPage.items,
    runsTotal: runsPage.total,
    runsLoading: runsPage.loading,
    runsQuery: runsPage.query,
    setRunsQuery: runsPage.setQuery,
    runsSort: runsPage.sort,
    runsDir: runsPage.dir,
    toggleRunsSort: runsPage.toggleSort,
    runsLimit: runsPage.limit,
    setRunsLimit: runsPage.setLimit,
    runsOffset: runsPage.offset,
    setRunsOffset: runsPage.setOffset,
    openRun,
    busy,
    error: error ?? runsPage.error,
    launch,
    open,
    closeRun,
    remove,
  };
}
