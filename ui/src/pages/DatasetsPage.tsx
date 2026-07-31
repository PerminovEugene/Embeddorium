import { useCallback, useEffect, useMemo, useState } from "react";
import { createDataset, deleteDataset, fetchDatasets } from "../api/datasets";
import { PageQuery } from "../api/pagination";
import { usePagedResource } from "../hooks/usePagedResource";
import { fetchActorConfigs } from "../api/actorConfigs";
import DatasetList from "../components/datasets/DatasetList";
import DatasetForm from "../components/datasets/DatasetForm";
import DatasetPreparationPanel from "../components/datasets/DatasetPreparationPanel";
import DatasetPreparationResults from "../components/datasets/DatasetPreparationResults";
import DatasetArtifactViewer from "../components/datasets/DatasetArtifactViewer";
import {
  Dataset,
  DatasetFormValues,
  isPreparing,
  PREP_POLL_INTERVAL_MS,
} from "../components/datasets/types";
import { ActorConfigMap } from "../components/actor-settings/types";
import { usePolling } from "../hooks/usePolling";
import { Plus } from "lucide-react";
import {
  Badge,
  Button,
  ConfirmDialog,
  ErrorBanner,
  MasterDetail,
  Page,
  Pagination,
  Panel,
  PanelBody,
  PanelHeader,
  PollCountdown,
  SearchInput,
  Tabs,
  WorkspaceStack,
} from "../components/ui";

// Right-hand workspace tabs: configuration, preparation, its source-level
// outcomes, and the raw/canonical artifact reader.
type DatasetTab = "config" | "preparation" | "results" | "artifacts";

const DatasetsPage = () => {
  // Strategy configs for the preparation actors, discovered from the backend.
  const [actorConfigs, setActorConfigs] = useState<ActorConfigMap>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // null selection === "create new".
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DatasetTab>("config");
  // When set, a delete confirmation is pending for the selected dataset.
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const fetchPage = useCallback(
    (query: PageQuery, signal: AbortSignal) => fetchDatasets(query, signal),
    [],
  );

  const {
    items: datasets,
    setItems: setDatasets,
    total,
    loading,
    query,
    setQuery,
    limit,
    setLimit,
    offset,
    setOffset,
    reload,
  } = usePagedResource<Dataset>({
    fetchPage,
    pageSize: 25,
    initialSort: "createdAt",
    errorMessage: "Failed to load datasets",
  });

  // Preparation actor settings are plugin-declared, so the form can't render
  // until these arrive. A failure here is non-fatal: the dataset CRUD form
  // still works, only the preparation fields are missing.
  useEffect(() => {
    let active = true;
    fetchActorConfigs()
      .then((configs) => {
        if (active) setActorConfigs(configs);
      })
      .catch((err) => console.error("Failed to load actor configs:", err));
    return () => {
      active = false;
    };
  }, []);

  // Replace one dataset in place, keeping list order stable as its preparation
  // state changes.
  const handleDatasetChange = useCallback(
    (updated: Dataset) => {
      setDatasets((prev) =>
        prev.map((d) => (d.id === updated.id ? updated : d)),
      );
    },
    [setDatasets],
  );

  const selectedDataset = useMemo(
    () => datasets.find((d) => d.id === selectedId) ?? null,
    [datasets, selectedId],
  );

  // Preparation runs in a background worker, so nothing on this page changes on
  // its own except while one is in flight. One timer for the whole page drives
  // the registry, the progress table and the results table together — polled
  // separately they would each re-fetch on their own schedule and the countdown
  // bar could only ever describe one of them.
  const live = useMemo(() => datasets.some(isPreparing), [datasets]);

  const pollCycle = usePolling({
    active: live,
    intervalMs: PREP_POLL_INTERVAL_MS,
    // Silent: the rows stay on screen while the request is in flight. Swapping
    // a populated registry for a skeleton every 5 s reads as data loss.
    onTick: () => reload({ silent: true }),
  });

  // What the open tab re-reads on. It changes on every poll while the selected
  // dataset is preparing, and once more when the run ends — the last tick can
  // race the worker's final source, so without that the table would sit one row
  // short until the reader hit Refresh. Null for a dataset with nothing to
  // watch, which leaves its tabs alone.
  const refreshToken = selectedDataset
    ? isPreparing(selectedDataset)
      ? `poll:${pollCycle}`
      : `settled:${selectedDataset.preparationStatus}:${selectedDataset.preparationGeneration}`
    : null;

  const handleCreateNew = () => {
    setSelectedId(null);
    // Preparation only applies to an existing dataset, so fall back to config.
    setActiveTab("config");
  };

  // Preparation is meaningless without a saved dataset; pin to config until one
  // is selected.
  const effectiveTab: DatasetTab = selectedDataset ? activeTab : "config";

  const handleSubmit = async (values: DatasetFormValues) => {
    if (selectedDataset) return;
    setSubmitting(true);
    setError(null);
    try {
      const created = await createDataset(values);
      setSelectedId(created.id);
      // Refetch rather than prepending: the new row's place depends on the
      // active sort and filter, and the page it lands on depends on `total`.
      reload();
    } catch (err) {
      console.error("Failed to save dataset:", err);
      setError("Failed to save dataset");
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedDataset) return;
    setConfirmingDelete(false);
    setSubmitting(true);
    setError(null);
    try {
      await deleteDataset(selectedDataset.id);
      setSelectedId(null);
      // Refetch so the page backfills from the next one and `total` stays true.
      reload();
    } catch (err) {
      console.error("Failed to delete dataset:", err);
      setError("Failed to delete dataset");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Page
      title="Datasets"
      description="Sources, documents and preparation configuration for the corpora you index."
      badge={
        live ? (
          <Badge tone="accent" dot>
            live
          </Badge>
        ) : (
          !loading && (
            <Badge tone="neutral" mono>
              {total}
            </Badge>
          )
        )
      }
      layout="workspace"
    >
      <WorkspaceStack>
        {/* Shown only while a dataset is preparing — it is the one time this
            page refreshes itself. */}
        {live && (
          <PollCountdown
            cycle={pollCycle}
            intervalMs={PREP_POLL_INTERVAL_MS}
            title="A dataset is preparing — the bar shows when the data refreshes next"
          />
        )}

        {error && (
          <ErrorBanner message={error} onDismiss={() => setError(null)} />
        )}

        <MasterDetail
          master={
            /* Left: dataset registry. */
            <Panel className="flex min-h-0 flex-col">
              <PanelHeader
                title="Registry"
                description={
                  query.trim() ? `${total} matching` : `${total} configured`
                }
                actions={
                  <Button
                    size="sm"
                    variant={selectedId === null ? "primary" : "secondary"}
                    icon={<Plus size={12} />}
                    onClick={handleCreateNew}
                  >
                    New dataset
                  </Button>
                }
              />
              <PanelBody
                padding="none"
                className="flex min-h-0 flex-1 flex-col overflow-hidden"
              >
                <DatasetList
                  datasets={datasets}
                  selectedId={selectedId}
                  onSelect={(d) => setSelectedId(d.id)}
                  loading={loading}
                  empty={
                    query.trim()
                      ? "No datasets match this search."
                      : "No datasets yet."
                  }
                  header={
                    <div className="border-b border-line p-2">
                      <SearchInput
                        value={query}
                        onValueChange={setQuery}
                        placeholder="Filter datasets…"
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
                      itemLabel="dataset"
                      loading={loading}
                    />
                  }
                />
              </PanelBody>
            </Panel>
          }
          detail={
            /* Right: configuration and preparation split into tabs.
               Preparation is only reachable once a dataset exists to prepare. */
            <Panel className="flex max-h-full min-h-0 flex-col">
              <PanelHeader
                title={selectedDataset ? selectedDataset.name : "New dataset"}
                description={
                  effectiveTab === "preparation"
                    ? "Fetch, filter and parse this dataset into an indexable corpus."
                    : effectiveTab === "results"
                      ? "See which files and URLs were prepared, filtered out, skipped or failed."
                      : effectiveTab === "artifacts"
                        ? "Inspect the raw and parsed text stored for each source."
                        : selectedDataset
                          ? "Source configuration for this dataset."
                          : "Register a new local or web source."
                }
              />
              <Tabs
                className="gap-1 px-4 py-2"
                activeId={effectiveTab}
                onChange={(id) => setActiveTab(id as DatasetTab)}
                tabs={[
                  { id: "config", label: "Configuration" },
                  {
                    id: "preparation",
                    label: "Preparation",
                    disabled: !selectedDataset,
                  },
                  {
                    id: "results",
                    label: "Preparation results",
                    disabled: !selectedDataset,
                  },
                  {
                    id: "artifacts",
                    label: "Source artifacts",
                    disabled: !selectedDataset,
                  },
                ]}
              />
              {/* The two form tabs render their own scroll region so their
                  action bar can sit at the bottom of the panel; the two
                  read-only tabs are plain scrolling bodies. */}
              {effectiveTab === "preparation" && selectedDataset ? (
                <DatasetPreparationPanel
                  // Remount on selection change so the panel reloads its
                  // config instead of briefly showing the previous dataset's
                  // settings.
                  key={selectedDataset.id}
                  dataset={selectedDataset}
                  actorConfigs={actorConfigs}
                  onDatasetChange={handleDatasetChange}
                  onViewResults={() => setActiveTab("results")}
                  refreshToken={refreshToken}
                />
              ) : effectiveTab === "results" && selectedDataset ? (
                <PanelBody className="min-h-0 flex-1 overflow-y-auto">
                  <DatasetPreparationResults
                    key={selectedDataset.id}
                    datasetId={selectedDataset.id}
                    refreshToken={refreshToken}
                  />
                </PanelBody>
              ) : effectiveTab === "artifacts" && selectedDataset ? (
                <PanelBody className="min-h-0 flex-1 overflow-y-auto">
                  <DatasetArtifactViewer
                    key={selectedDataset.id}
                    datasetId={selectedDataset.id}
                  />
                </PanelBody>
              ) : (
                <DatasetForm
                  dataset={selectedDataset}
                  onSubmit={handleSubmit}
                  onDelete={() => setConfirmingDelete(true)}
                  submitting={submitting}
                />
              )}
            </Panel>
          }
        />
      </WorkspaceStack>

      <ConfirmDialog
        open={confirmingDelete}
        title="Delete dataset"
        message={
          <>
            Delete{" "}
            <span className="font-mono text-ink">{selectedDataset?.name}</span>?
            This cannot be undone.
          </>
        }
        confirmLabel="Delete"
        busy={submitting}
        onConfirm={handleDelete}
        onCancel={() => setConfirmingDelete(false)}
      />
    </Page>
  );
};

export default DatasetsPage;
