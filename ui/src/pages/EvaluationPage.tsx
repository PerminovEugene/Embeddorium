import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { ListChecks, Plus } from "lucide-react";
import { EvaluationSet } from "../api/evaluation";
import {
  NewEvaluationSetValues,
  useEvaluationSets,
} from "../hooks/useEvaluationSets";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorBanner,
  MasterDetail,
  Page,
  Pagination,
  Panel,
  PanelBody,
  PanelHeader,
  SearchInput,
  WorkspaceStack,
} from "../components/ui";
import CorpusStateBadge from "../components/evaluation/CorpusStateBadge";
import EvaluationSetList from "../components/evaluation/EvaluationSetList";
import {
  EvaluationSetDetail,
  NewEvaluationSetForm,
} from "../components/evaluation/EvaluationSetDetail";

/**
 * Landing page for the Evaluation area: the registry of reusable retrieval
 * benchmarks, and the detail of whichever one is selected.
 *
 * Structurally identical to Providers, Datasets and Indexing — registry left,
 * selection right, a null selection meaning "create". A set is bound to its
 * Dataset here, once, before any annotation happens, which is why the
 * annotation workspace never asks for a Dataset per query.
 *
 * The selection lives in `?set=<id>` so a specific set can be linked to.
 */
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

  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("set");

  // Set awaiting the first delete confirmation.
  const [pendingDelete, setPendingDelete] = useState<EvaluationSet | null>(null);
  // Set and service message awaiting the second, forced confirmation — shown
  // only when deleting would also destroy completed runs.
  const [forcePrompt, setForcePrompt] = useState<{
    set: EvaluationSet;
    message: string;
  } | null>(null);

  const form = useForm<NewEvaluationSetValues>({
    defaultValues: { name: "", datasetId: "", description: "" },
  });
  const { reset, setValue } = form;

  const selectedSet = useMemo(
    () => sets.find((s) => s.id === selectedId) ?? null,
    [sets, selectedId],
  );

  const select = (id: string | null) =>
    setSearchParams(id ? { set: id } : {}, { replace: true });

  // Drop a stale ?set= id (deleted row, or a bad link) once loading is done, so
  // the page doesn't sit on a selection that no longer resolves.
  useEffect(() => {
    if (loading || !selectedId || selectedSet) return;
    setSearchParams({}, { replace: true });
  }, [loading, selectedId, selectedSet, setSearchParams]);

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
      return;
    }
    // The row is gone, so the detail pane must not keep pointing at it.
    if (selectedId === set.id) select(null);
  };

  const confirmForce = () => {
    if (!forcePrompt) return;
    const { set } = forcePrompt;
    setForcePrompt(null);
    if (selectedId === set.id) select(null);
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
      layout="workspace"
    >
      <WorkspaceStack>
        {error && <ErrorBanner message={error} />}

        <MasterDetail
          master={
            /* Left: the set registry. */
            <Panel className="flex min-h-0 flex-col">
              <PanelHeader
                title="Evaluation sets"
                description={
                  query.trim() ? `${total} matching` : `${total} configured`
                }
                actions={
                  <Button
                    size="sm"
                    variant={selectedId === null ? "primary" : "secondary"}
                    icon={<Plus size={12} />}
                    onClick={() => select(null)}
                  >
                    New set
                  </Button>
                }
              />
              <PanelBody
                padding="none"
                className="flex min-h-0 flex-1 flex-col overflow-hidden"
              >
                <EvaluationSetList
                  sets={sets}
                  selectedId={selectedId}
                  onSelect={(s) => select(s.id)}
                  loading={loading}
                  empty={
                    <EmptyState
                      size="inline"
                      icon={<ListChecks size={18} />}
                      title={
                        query.trim()
                          ? "No matching sets"
                          : "No evaluation sets yet"
                      }
                      description={
                        query.trim()
                          ? "Try a different filter."
                          : "Create one against a prepared dataset to start annotating relevant passages."
                      }
                    />
                  }
                  header={
                    <div className="border-b border-line p-2">
                      <SearchInput
                        value={query}
                        onValueChange={setQuery}
                        placeholder="Filter by name or description…"
                        aria-label="Filter evaluation sets"
                      />
                    </div>
                  }
                  footer={
                    <Pagination
                      total={total}
                      limit={limit}
                      offset={offset}
                      onOffsetChange={setOffset}
                      onLimitChange={setLimit}
                      itemLabel="set"
                      loading={loading}
                    />
                  }
                />
              </PanelBody>
            </Panel>
          }
          detail={
            /* Right: the selected set, or the create form when none is. */
            <Panel className="flex max-h-full min-h-0 flex-col">
              <PanelHeader
                title={selectedSet ? selectedSet.name : "New evaluation set"}
                description={
                  selectedSet
                    ? "Ground truth pinned to this set's prepared dataset."
                    : "Pin a prepared dataset's corpus as ground truth."
                }
                actions={
                  selectedSet && (
                    <CorpusStateBadge state={selectedSet.corpusState} />
                  )
                }
              />
              {selectedSet ? (
                <EvaluationSetDetail
                  set={selectedSet}
                  busy={busy}
                  onDuplicate={(s) => void duplicate(s)}
                  onDelete={setPendingDelete}
                />
              ) : (
                <NewEvaluationSetForm
                  form={form}
                  datasets={datasets}
                  busy={busy}
                  onSubmit={onSubmit}
                />
              )}
            </Panel>
          }
        />
      </WorkspaceStack>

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
