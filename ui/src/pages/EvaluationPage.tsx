import { useEffect } from "react";
import { Link } from "react-router-dom";
import { useForm } from "react-hook-form";
import { EvaluationSet } from "../api/evaluation";
import {
  NewEvaluationSetValues,
  useEvaluationSets,
} from "../hooks/useEvaluationSets";
import Card from "../components/common/Card";
import CorpusStateBadge from "../components/evaluation/CorpusStateBadge";

// Landing page for the Evaluation area: lists reusable retrieval benchmarks and
// creates new ones against a prepared Dataset.
//
// A set is bound to its Dataset here, once, before any annotation happens —
// which is why the annotation workspace never asks for a Dataset per query.
const EvaluationPage = () => {
  const { sets, datasets, loading, busy, error, create, duplicate, remove } =
    useEvaluationSets();

  const { register, handleSubmit, reset, setValue } =
    useForm<NewEvaluationSetValues>({
      defaultValues: { name: "", datasetId: "", description: "" },
    });

  // Default the dataset select to the first option once datasets arrive.
  useEffect(() => {
    if (datasets.length) setValue("datasetId", datasets[0].id);
  }, [datasets, setValue]);

  const onSubmit = async (values: NewEvaluationSetValues) => {
    await create(values);
    reset({ name: "", datasetId: values.datasetId, description: "" });
  };

  const handleDelete = (set: EvaluationSet) => {
    if (!window.confirm(`Delete evaluation set "${set.name}"?`)) return;
    // The service refuses when completed runs exist, since deleting the set
    // destroys their results too; that warrants a second, informed confirmation.
    void remove(set, (message) =>
      window.confirm(`${message}\n\nDelete the set and its runs anyway?`),
    );
  };

  return (
    <section>
      {error && (
        <p className="mb-6 rounded-lg border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[1fr_22rem]">
        <Card title="Evaluation sets" padding="tight">
          {loading ? (
            <p className="p-4 text-sm text-emd-placeholder">Loading…</p>
          ) : sets.length === 0 ? (
            <p className="p-4 text-sm text-emd-placeholder">
              No evaluation sets yet. Create one against a prepared Dataset to
              start annotating relevant passages.
            </p>
          ) : (
            <ul className="divide-y divide-emd-border/15">
              {sets.map((set) => (
                <li key={set.id} className="flex flex-col gap-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <Link
                        to={`/evaluation/${set.id}`}
                        className="font-semibold text-emd-text hover:text-emd-primary"
                      >
                        {set.name}
                      </Link>
                      <p className="truncate text-xs text-emd-placeholder">
                        Dataset: {set.datasetName}
                      </p>
                    </div>
                    <CorpusStateBadge state={set.corpusState} />
                  </div>

                  {set.description && (
                    <p className="text-sm text-emd-text/70">{set.description}</p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-emd-placeholder">
                    <span>
                      {set.annotatedCaseCount}/{set.caseCount} queries annotated
                    </span>
                    <span>{set.judgmentCount} passages marked</span>
                    <span className="text-emd-placeholder/80">
                      corpus gen {set.corpusGeneration}
                    </span>
                  </div>

                  {/* Annotation progress: the "is this ready to run?" signal. */}
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-emd-background/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-emd-primary to-emd-accent transition-all"
                      style={{
                        width: `${
                          set.caseCount
                            ? (set.annotatedCaseCount / set.caseCount) * 100
                            : 0
                        }%`,
                      }}
                    />
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <Link
                      to={`/evaluation/${set.id}`}
                      className="rounded-lg bg-emd-accent px-3 py-1.5 text-xs font-semibold text-emd-button-text transition-colors hover:bg-emd-primary"
                    >
                      Open &amp; annotate
                    </Link>
                    <Link
                      to={`/evaluation/${set.id}/runs`}
                      className="rounded-lg border border-emd-border/25 px-3 py-1.5 text-xs text-emd-text/80 transition-colors hover:text-emd-primary"
                    >
                      Runs
                    </Link>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void duplicate(set)}
                      className="cursor-pointer rounded-lg border border-emd-border/25 px-3 py-1.5 text-xs text-emd-text/80 transition-colors hover:text-emd-primary disabled:opacity-50"
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleDelete(set)}
                      className="cursor-pointer rounded-lg border border-red-500/40 px-3 py-1.5 text-xs text-red-600 transition-colors hover:bg-red-500/10 disabled:opacity-50"
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="New evaluation set">
          <form
            onSubmit={handleSubmit(onSubmit)}
            className="flex flex-col gap-4"
          >
            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-emd-text/80">Name</span>
              <input
                {...register("name", { required: true })}
                placeholder="Support questions v1"
                className="rounded-lg border border-emd-border/25 bg-white px-3 py-2 text-emd-text outline-none focus:border-emd-primary"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-emd-text/80">
                Prepared Dataset
              </span>
              <select
                {...register("datasetId", { required: true })}
                className="rounded-lg border border-emd-border/25 bg-white px-3 py-2 text-emd-text outline-none focus:border-emd-primary"
              >
                {datasets.map((dataset) => (
                  <option key={dataset.id} value={dataset.id}>
                    {dataset.name}
                  </option>
                ))}
              </select>
              <span className="text-xs text-emd-placeholder">
                The set pins this Dataset's corpus as it is now. Chosen once —
                every query in the set annotates the same corpus.
              </span>
            </label>

            <label className="flex flex-col gap-1.5 text-sm">
              <span className="font-medium text-emd-text/80">Description</span>
              <textarea
                {...register("description")}
                rows={3}
                className="rounded-lg border border-emd-border/25 bg-white px-3 py-2 text-emd-text outline-none focus:border-emd-primary"
              />
            </label>

            <button
              type="submit"
              disabled={busy || datasets.length === 0}
              className="cursor-pointer rounded-xl bg-emd-primary px-4 py-2.5 font-semibold text-emd-button-text shadow-md transition-all hover:shadow-lg active:scale-[0.98] disabled:opacity-50"
            >
              Create set
            </button>
          </form>
        </Card>
      </div>
    </section>
  );
};

export default EvaluationPage;
