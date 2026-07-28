import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useForm } from "react-hook-form";
import { EvaluationSet } from "../api/evaluation";
import {
  NewEvaluationSetValues,
  useEvaluationSets,
} from "../hooks/useEvaluationSets";
import { ListChecks } from "lucide-react";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  Field,
  Page,
  Pagination,
  Panel,
  PanelBody,
  PanelHeader,
  SearchInput,
  Select,
  SkeletonRows,
  Toolbar,
  Textarea,
  TextInput,
} from "../components/ui";
import CorpusStateBadge from "../components/evaluation/CorpusStateBadge";

// Landing page for the Evaluation area: lists reusable retrieval benchmarks and
// creates new ones against a prepared Dataset.
//
// A set is bound to its Dataset here, once, before any annotation happens —
// which is why the annotation workspace never asks for a Dataset per query.
const EvaluationPage = () => {
  const {
    sets,
    datasets,
    loading,
    busy,
    error,
    create,
    duplicate,
    remove,
    forceRemove,
    total,
    query,
    setQuery,
    limit,
    setLimit,
    offset,
    setOffset,
  } = useEvaluationSets();

  // Set awaiting the first delete confirmation.
  const [pendingDelete, setPendingDelete] = useState<EvaluationSet | null>(null);
  // Set and service message awaiting the second, forced confirmation — shown
  // only when deleting would also destroy completed runs.
  const [forcePrompt, setForcePrompt] = useState<{
    set: EvaluationSet;
    message: string;
  } | null>(null);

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

  // Delete confirmed: attempt it, and escalate to a forced confirmation when the
  // service refuses because completed runs would be destroyed alongside the set.
  const confirmDelete = async () => {
    if (!pendingDelete) return;
    const set = pendingDelete;
    setPendingDelete(null);
    const result = await remove(set);
    if (result.needsForce && result.message) {
      setForcePrompt({ set, message: result.message });
    }
  };

  const confirmForce = () => {
    if (!forcePrompt) return;
    const { set } = forcePrompt;
    setForcePrompt(null);
    void forceRemove(set);
  };

  return (
    <Page
      title="Evaluation"
      description="Ground-truth sets, relevance judgments and benchmark runs."
      badge={
        !loading && (
          <Badge tone="neutral" mono>
            {total}
          </Badge>
        )
      }
    >
      {error && (
        <div className="mb-3">
          <ErrorBanner message={error} />
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[1fr_20rem] xl:grid-cols-[1fr_22rem]">
        <Panel>
          <PanelHeader
            title="Evaluation sets"
            description={
              query.trim()
                ? `${total} matching`
                : `${total} set${total === 1 ? "" : "s"}`
            }
          />
          <Toolbar>
            <SearchInput
              value={query}
              onValueChange={setQuery}
              placeholder="Filter by name or description…"
              className="min-w-64 flex-1"
            />
          </Toolbar>
          {loading ? (
            <SkeletonRows rows={4} />
          ) : sets.length === 0 ? (
            <EmptyState
              icon={<ListChecks size={18} />}
              title={
                query.trim() ? "No matching sets" : "No evaluation sets yet"
              }
              description={
                query.trim()
                  ? "Try a different filter."
                  : "Create one against a prepared Dataset to start annotating relevant passages."
              }
            />
          ) : (
            <ul className="divide-y divide-line/15">
              {sets.map((set) => (
                <li key={set.id} className="flex flex-col gap-2 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <Link
                        to={`/evaluation/${set.id}`}
                        className="font-semibold text-ink hover:text-accent"
                      >
                        {set.name}
                      </Link>
                      <p className="truncate text-xs text-ink-muted">
                        Dataset: {set.datasetName}
                      </p>
                    </div>
                    <CorpusStateBadge state={set.corpusState} />
                  </div>

                  {set.description && (
                    <p className="text-sm text-ink/70">{set.description}</p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-muted">
                    <span>
                      {set.annotatedCaseCount}/{set.caseCount} queries annotated
                    </span>
                    <span>{set.judgmentCount} passages marked</span>
                    <span className="text-ink-muted/80">
                      corpus gen {set.corpusGeneration}
                    </span>
                  </div>

                  {/* Annotation progress: the "is this ready to run?" signal. */}
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-app/10">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-accent to-accent transition-all"
                      style={{
                        width: `${
                          set.caseCount
                            ? (set.annotatedCaseCount / set.caseCount) * 100
                            : 0
                        }%`,
                      }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <Link to={`/evaluation/${set.id}`}>
                      <Button size="sm" variant="primary">
                        Open &amp; annotate
                      </Button>
                    </Link>
                    <Link to={`/evaluation/${set.id}/runs`}>
                      <Button size="sm">Runs</Button>
                    </Link>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() => void duplicate(set)}
                    >
                      Duplicate
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={busy}
                      onClick={() => setPendingDelete(set)}
                    >
                      Delete
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <Pagination
            total={total}
            limit={limit}
            offset={offset}
            onOffsetChange={setOffset}
            onLimitChange={setLimit}
            itemLabel="set"
            loading={loading}
          />
        </Panel>

        <Panel>
          <PanelHeader
            title="New evaluation set"
            description="Pin a prepared dataset's corpus as ground truth."
          />
          <PanelBody>
            <form
              onSubmit={handleSubmit(onSubmit)}
              className="flex flex-col gap-3"
            >
              <Field label="Name" htmlFor="eval-set-name" required>
                <TextInput
                  id="eval-set-name"
                  placeholder="Support questions v1"
                  {...register("name", { required: true })}
                />
              </Field>

              <Field
                label="Prepared dataset"
                htmlFor="eval-set-dataset"
                required
                description="The set pins this dataset's corpus as it is now. Chosen once — every query in the set annotates the same corpus."
              >
                <Select
                  id="eval-set-dataset"
                  options={datasets.map((dataset) => ({
                    value: dataset.id,
                    label: dataset.name,
                  }))}
                  {...register("datasetId", { required: true })}
                />
              </Field>

              <Field label="Description" htmlFor="eval-set-description">
                <Textarea id="eval-set-description" {...register("description")} />
              </Field>

              <Button
                type="submit"
                variant="primary"
                loading={busy}
                disabled={datasets.length === 0}
              >
                Create set
              </Button>

              {datasets.length === 0 && (
                <p className="text-[11px] text-ink-muted">
                  No prepared datasets available. Prepare a dataset first.
                </p>
              )}
            </form>
          </PanelBody>
        </Panel>
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete evaluation set"
        message={
          <>
            Delete evaluation set{" "}
            <span className="font-mono text-ink">{pendingDelete?.name}</span>?
            This cannot be undone.
          </>
        }
        confirmLabel="Delete"
        busy={busy}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />

      <ConfirmDialog
        open={forcePrompt !== null}
        title="Delete set and its runs"
        message={
          <>
            {forcePrompt?.message}
            <br />
            <br />
            Delete the set and its runs anyway?
          </>
        }
        confirmLabel="Delete everything"
        busy={busy}
        onConfirm={confirmForce}
        onCancel={() => setForcePrompt(null)}
      />
    </Page>
  );
};

export default EvaluationPage;
