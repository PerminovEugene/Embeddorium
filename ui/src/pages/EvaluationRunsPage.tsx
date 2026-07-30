import { useCallback, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ListChecks } from "lucide-react";
import { useEvaluationRuns } from "../hooks/useEvaluationRuns";
import {
  PipelineConfig,
  defaultPipeline,
} from "../components/search-config/pipeline";
import {
  Button,
  ConfirmDialog,
  ErrorBanner,
  Page,
  Tabs,
  WarningBanner,
} from "../components/ui";
import CorpusStateBadge from "../components/evaluation/CorpusStateBadge";
import RunConfigForm from "../components/evaluation/RunConfigForm";
import RunHistoryList from "../components/evaluation/RunHistoryList";
import RunResultsView from "../components/evaluation/RunResultsView";

type TabId = "configure" | "runs";

/**
 * Launch and inspect Evaluation Runs for one set.
 *
 * Two tabs rather than two columns. Configuring a run is now the full staged
 * search pipeline — the same form the Search Lab uses, because a benchmark that
 * scored a *reduced* configuration would be measuring something the user cannot
 * ship. That form needs the page's width, and so does a results table comparing
 * several pipelines across every query; neither fits in a 20rem sidebar.
 *
 * The active tab lives in `?tab=` so a results view stays linkable.
 */
const EvaluationRunsPage = () => {
  const { setId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const active: TabId = params.get("tab") === "runs" ? "runs" : "configure";

  const {
    evaluationSet,
    staleness,
    pipelines,
    runs,
    runsTotal,
    runsLoading,
    runsLimit,
    setRunsLimit,
    runsOffset,
    setRunsOffset,
    openRun,
    busy,
    error,
    launch,
    open,
    remove,
  } = useEvaluationRuns(setId);

  // The configuration being edited. Local to the page: unlike the Search Lab's
  // form it is not persisted, because the meaningful starting point for the next
  // run is an *earlier run's* config, which the "Start from" menu offers
  // explicitly rather than restoring silently.
  const [pipelineConfig, setPipelineConfig] =
    useState<PipelineConfig>(defaultPipeline());

  // Id of the run awaiting a delete confirmation, if any.
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const goToTab = useCallback(
    (id: string) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          // "configure" is the default view, so it stays out of the URL.
          if (id === "configure") next.delete("tab");
          else next.set("tab", id);
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  // A finished run is the answer to the question the Configure tab asked, so
  // launching moves the user to it rather than leaving the scores a tab away.
  const onLaunch: typeof launch = async (ids, pipeline, policy) => {
    const run = await launch(ids, pipeline, policy);
    if (run) goToTab("runs");
    return run;
  };

  const onOpenRun = (runId: string) => {
    void open(runId);
    goToTab("runs");
  };

  return (
    <Page
      title={evaluationSet?.name ?? "Evaluation runs"}
      description={
        evaluationSet
          ? `${evaluationSet.annotatedCaseCount} of ${evaluationSet.caseCount} queries annotated · ${evaluationSet.judgmentCount} marked passages · ${evaluationSet.datasetName}`
          : undefined
      }
      breadcrumb={
        <Link
          to="/evaluation"
          className="text-xs text-ink-muted transition-colors duration-150 hover:text-accent"
        >
          ← Evaluation
        </Link>
      }
      badge={
        evaluationSet && <CorpusStateBadge state={evaluationSet.corpusState} />
      }
      actions={
        <Link to={`/evaluation/${setId}`}>
          <Button icon={<ListChecks size={12} />}>Annotate</Button>
        </Link>
      }
      tabs={
        <Tabs
          tabs={[
            { id: "configure", label: "Configure" },
            { id: "runs", label: "Runs", count: runsTotal || undefined },
          ]}
          activeId={active}
          onChange={goToTab}
          className="border-b-0"
        />
      }
    >
      <div className="flex flex-col gap-3">
        {error && <ErrorBanner message={error} />}

        {staleness && !staleness.isRunnable && (
          <WarningBanner
            title={`${staleness.staleJudgments.length} marked ${
              staleness.staleJudgments.length === 1 ? "passage" : "passages"
            } no longer match the dataset text`}
            message="Runs are blocked until they are reviewed on the annotation page — otherwise the scores would look valid while measuring against text nobody annotated."
          />
        )}

        {active === "configure" ? (
          <RunConfigForm
            evaluationSet={evaluationSet}
            pipelines={pipelines}
            runs={runs}
            runnable={staleness?.isRunnable ?? false}
            busy={busy}
            onLaunch={(ids, pipeline, policy) =>
              void onLaunch(ids, pipeline, policy)
            }
            pipelineConfig={pipelineConfig}
            onPipelineChange={setPipelineConfig}
          />
        ) : (
          <>
            <RunHistoryList
              runs={runs}
              loading={runsLoading}
              openRunId={openRun?.id ?? null}
              onOpen={onOpenRun}
              onDelete={setPendingDeleteId}
              busy={busy}
              total={runsTotal}
              limit={runsLimit}
              offset={runsOffset}
              onLimitChange={setRunsLimit}
              onOffsetChange={setRunsOffset}
            />
            {openRun && <RunResultsView run={openRun} />}
          </>
        )}
      </div>

      <ConfirmDialog
        open={pendingDeleteId !== null}
        title="Delete evaluation run"
        message="Delete this run and its scores? This cannot be undone."
        confirmLabel="Delete"
        busy={busy}
        onConfirm={() => {
          const id = pendingDeleteId;
          setPendingDeleteId(null);
          if (id) void remove(id);
        }}
        onCancel={() => setPendingDeleteId(null)}
      />
    </Page>
  );
};

export default EvaluationRunsPage;
