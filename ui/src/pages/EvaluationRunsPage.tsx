import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { RunFormValues, useEvaluationRuns } from "../hooks/useEvaluationRuns";
import Card from "../components/common/Card";
import PageHeader from "../components/common/PageHeader";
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
    <section>
      <PageHeader
        eyebrow="Evaluation runs"
        title={evaluationSet?.name ?? "Evaluation runs"}
        description={
          evaluationSet
            ? `${evaluationSet.annotatedCaseCount} annotated queries · ${evaluationSet.judgmentCount} ground-truth passages · dataset ${evaluationSet.datasetName}`
            : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-3">
            {evaluationSet && (
              <CorpusStateBadge state={evaluationSet.corpusState} />
            )}
            <Link
              to={`/evaluation/${setId}`}
              className="rounded-xl border border-white/20 px-4 py-2.5 text-sm text-emd-panel/80 hover:text-emd-primary"
            >
              Back to annotation
            </Link>
          </div>
        }
      />

      {error && (
        <p className="mb-4 rounded-lg border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      )}

      {staleness && !staleness.isRunnable && (
        <p className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          {staleness.staleJudgments.length} judgment(s) no longer match the
          dataset text. Runs are blocked until they are reviewed — otherwise the
          results would look valid while scoring against text nobody annotated.
        </p>
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <Card title="New run">
          <form
            onSubmit={handleSubmit(onSubmit)}
            className="flex flex-col gap-4 text-sm"
          >
            <div>
              <p className="mb-2 font-medium text-emd-text/80">Pipelines</p>
              {pipelines.length === 0 ? (
                <p className="text-xs text-emd-placeholder">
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
                        <span className="text-emd-text">{pipeline.name}</span>
                        <span className="text-xs text-emd-placeholder/80">
                          {pipeline.status}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <label className="flex flex-col gap-1.5">
              <span className="font-medium text-emd-text/80">
                Retrieval method
              </span>
              <select
                {...register("searchMethod")}
                className="rounded-lg border border-emd-border/25 bg-white px-3 py-2 text-emd-text outline-none focus:border-emd-primary"
              >
                <option value="semantic">Semantic</option>
                <option value="keyword">Keyword (BM25)</option>
                <option value="hybrid">Hybrid (RRF)</option>
              </select>
              <span className="text-xs text-emd-placeholder">
                Executed through the same search path as interactive search.
              </span>
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="font-medium text-emd-text/80">Top K</span>
              <input
                type="number"
                min={1}
                {...register("topK", { valueAsNumber: true, min: 1 })}
                className="rounded-lg border border-emd-border/25 bg-white px-3 py-2 text-emd-text outline-none focus:border-emd-primary"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="font-medium text-emd-text/80">
                Match threshold ({Math.round(Number(minCoverage) * 100)}%)
              </span>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                {...register("minCoverage", { valueAsNumber: true })}
              />
              <span className="text-xs text-emd-placeholder">
                How much of an expected passage a retrieved chunk must cover to
                count as a hit. The default (50%) rejects trivial one-character
                overlaps without demanding exact chunk boundaries.
              </span>
            </label>

            <button
              type="submit"
              disabled={!canRun}
              className="cursor-pointer rounded-xl bg-emd-primary px-4 py-2.5 font-semibold text-emd-button-text shadow-md transition-all hover:shadow-lg active:scale-[0.98] disabled:opacity-50"
            >
              {busy ? "Running…" : "Run evaluation"}
            </button>
          </form>
        </Card>

        <div className="flex min-w-0 flex-col gap-6">
          <Card title="Previous runs" padding="tight">
            {runs.length === 0 ? (
              <p className="p-4 text-sm text-emd-placeholder">No runs yet.</p>
            ) : (
              <ul className="divide-y divide-emd-border/15">
                {runs.map((run) => (
                  <li
                    key={run.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm text-emd-text">
                        {(run.config.pipelines ?? [])
                          .map((p) => p.name)
                          .join(" vs ") || "—"}
                      </p>
                      <p className="text-xs text-emd-placeholder">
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
                        className="cursor-pointer rounded-lg bg-emd-accent px-3 py-1.5 text-xs font-semibold text-emd-button-text hover:bg-emd-primary disabled:opacity-50"
                      >
                        View results
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          if (
                            window.confirm(
                              "Delete this evaluation run and its results?",
                            )
                          ) {
                            void remove(run.id);
                          }
                        }}
                        className="cursor-pointer rounded-lg border border-red-500/40 px-3 py-1.5 text-xs text-red-600 hover:bg-red-500/10 disabled:opacity-50"
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {openRun && <RunResultsView run={openRun} />}
        </div>
      </div>
    </section>
  );
};

export default EvaluationRunsPage;
