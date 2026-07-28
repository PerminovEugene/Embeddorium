import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { RunFormValues, useEvaluationRuns } from "../hooks/useEvaluationRuns";
import Card from "../components/common/Card";
import {
  Button,
  ConfirmDialog,
  ErrorBanner,
  Page,
  Pagination,
} from "../components/ui";
import CorpusStateBadge from "../components/evaluation/CorpusStateBadge";
import RunResultsView from "../components/evaluation/RunResultsView";

// Launch and inspect Evaluation Runs for one set.
const EvaluationRunsPage = () => {
  const { setId = "" } = useParams();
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

  // Pipeline selection is a multi-select of checkboxes rather than a form
  // field, so it is kept beside the form rather than inside it.
  const [selectedPipelineIds, setSelectedPipelineIds] = useState<string[]>([]);
  // Id of the run awaiting a delete confirmation, if any.
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const { register, handleSubmit, watch } = useForm<RunFormValues>({
    defaultValues: { searchMethod: "semantic", topK: 10, minCoverage: 0.5 },
  });
  const minCoverage = watch("minCoverage");

  const canRun =
    selectedPipelineIds.length > 0 && (staleness?.isRunnable ?? false) && !busy;

  const onSubmit = (values: RunFormValues) =>
    void launch(selectedPipelineIds, {
      ...values,
      // Number inputs and range inputs both register as strings.
      topK: Number(values.topK),
      minCoverage: Number(values.minCoverage),
    });

  return (
    <Page
      title={evaluationSet?.name ?? "Evaluation runs"}
      description={
        evaluationSet
          ? `${evaluationSet.annotatedCaseCount} annotated queries · ${evaluationSet.judgmentCount} ground-truth passages · dataset ${evaluationSet.datasetName}`
          : undefined
      }
      breadcrumb={
        <Link
          to="/evaluation"
          className="text-[11px] text-ink-muted transition-colors duration-150 hover:text-accent"
        >
          ← Evaluation
        </Link>
      }
      badge={
        evaluationSet && <CorpusStateBadge state={evaluationSet.corpusState} />
      }
      actions={
        <Link to={`/evaluation/${setId}`}>
          <Button>Back to annotation</Button>
        </Link>
      }
    >
      {error && (
        <div className="mb-3">
          <ErrorBanner message={error} />
        </div>
      )}

      {staleness && !staleness.isRunnable && (
        <p className="mb-3 rounded-sm border border-warn/40 bg-warn/10 px-2.5 py-2 text-[11px] text-warn">
          {staleness.staleJudgments.length} judgment(s) no longer match the
          dataset text. Runs are blocked until they are reviewed — otherwise the
          results would look valid while scoring against text nobody annotated.
        </p>
      )}

      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[20rem_minmax(0,1fr)] xl:grid-cols-[22rem_minmax(0,1fr)]">
        <Card title="New run">
          <form
            onSubmit={handleSubmit(onSubmit)}
            className="flex flex-col gap-4 text-sm"
          >
            <div>
              <p className="mb-2 font-medium text-ink/80">Pipelines</p>
              {pipelines.length === 0 ? (
                <p className="text-xs text-ink-muted">
                  No pipelines built from this set's Dataset. Only pipelines over
                  the same prepared corpus can be compared.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {pipelines.map((pipeline) => (
                    <li key={pipeline.id}>
                      <label
                        className={`flex items-center gap-2 ${
                          pipeline.selectable
                            ? "cursor-pointer"
                            : "cursor-not-allowed opacity-50"
                        }`}
                        title={
                          pipeline.selectable
                            ? undefined
                            : `Pipeline is ${pipeline.status}, not completed`
                        }
                      >
                        <input
                          type="checkbox"
                          disabled={!pipeline.selectable}
                          checked={selectedPipelineIds.includes(pipeline.id)}
                          onChange={() =>
                            setSelectedPipelineIds((prev) =>
                              prev.includes(pipeline.id)
                                ? prev.filter((p) => p !== pipeline.id)
                                : [...prev, pipeline.id],
                            )
                          }
                        />
                        <span className="text-ink">{pipeline.name}</span>
                        <span className="text-xs text-ink-muted/80">
                          {pipeline.status}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <label className="flex flex-col gap-1.5">
              <span className="font-medium text-ink/80">
                Retrieval method
              </span>
              <select
                {...register("searchMethod")}
                className="rounded-lg border border-line/25 bg-surface-input px-3 py-2 text-ink outline-none focus:border-accent"
              >
                <option value="semantic">Semantic</option>
                <option value="keyword">Keyword (BM25)</option>
                <option value="hybrid">Hybrid (RRF)</option>
              </select>
              <span className="text-xs text-ink-muted">
                Executed through the same search path as interactive search.
              </span>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="font-medium text-ink/80">Top K</span>
              <input
                type="number"
                min={1}
                {...register("topK", { valueAsNumber: true, min: 1 })}
                className="rounded-lg border border-line/25 bg-surface-input px-3 py-2 text-ink outline-none focus:border-accent"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="font-medium text-ink/80">
                Match threshold ({Math.round(Number(minCoverage) * 100)}%)
              </span>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                {...register("minCoverage", { valueAsNumber: true })}
              />
              <span className="text-xs text-ink-muted">
                How much of an expected passage a retrieved chunk must cover to
                count as a hit. The default (50%) rejects trivial one-character
                overlaps without demanding exact chunk boundaries.
              </span>
            </label>

            <button
              type="submit"
              disabled={!canRun}
              className="cursor-pointer rounded-xl border border-accent/40 bg-accent/15 px-4 py-2.5 font-semibold text-accent shadow-md transition-all hover:bg-accent/25 hover:shadow-lg active:scale-[0.98] disabled:opacity-50"
            >
              {busy ? "Running…" : "Run evaluation"}
            </button>
          </form>
        </Card>

        <div className="flex min-w-0 flex-col gap-6">
          <Card title="Previous runs" padding="tight">
            {runsLoading && runs.length === 0 ? (
              <p className="p-4 text-sm text-ink-muted">Loading runs…</p>
            ) : runs.length === 0 ? (
              <p className="p-4 text-sm text-ink-muted">No runs yet.</p>
            ) : (
              <ul className="divide-y divide-line/15">
                {runs.map((run) => (
                  <li
                    key={run.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm text-ink">
                        {(run.config.pipelines ?? [])
                          .map((p) => p.name)
                          .join(" vs ") || "—"}
                      </p>
                      <p className="text-xs text-ink-muted">
                        {run.status} · {run.config.caseCount ?? 0} queries ·{" "}
                        {run.createdAt
                          ? new Date(run.createdAt).toLocaleString()
                          : ""}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void open(run.id)}
                        className="cursor-pointer rounded-lg border border-accent/40 bg-accent/15 px-3 py-1.5 text-xs font-semibold text-accent hover:bg-accent/25 disabled:opacity-50"
                      >
                        View results
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setPendingDeleteId(run.id)}
                        className="cursor-pointer rounded-lg border border-danger/40 px-3 py-1.5 text-xs text-danger hover:bg-danger/10 disabled:opacity-50"
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <Pagination
              total={runsTotal}
              limit={runsLimit}
              offset={runsOffset}
              onOffsetChange={setRunsOffset}
              onLimitChange={setRunsLimit}
              itemLabel="run"
              loading={runsLoading}
            />
          </Card>

          {openRun && <RunResultsView run={openRun} />}
        </div>
      </div>

      <ConfirmDialog
        open={pendingDeleteId !== null}
        title="Delete evaluation run"
        message="Delete this evaluation run and its results? This cannot be undone."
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
