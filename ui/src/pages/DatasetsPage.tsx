import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createDataset,
  deleteDataset,
  fetchDatasets,
} from "../api/datasets";
import { fetchActorConfigs } from "../api/actorConfigs";
import DatasetList from "../components/datasets/DatasetList";
import DatasetForm from "../components/datasets/DatasetForm";
import DatasetPreparationPanel from "../components/datasets/DatasetPreparationPanel";
import DatasetPreparationResults from "../components/datasets/DatasetPreparationResults";
import DatasetArtifactViewer from "../components/datasets/DatasetArtifactViewer";
import { Dataset, DatasetFormValues } from "../components/datasets/types";
import { ActorConfigMap } from "../components/actor-settings/types";
import { Plus } from "lucide-react";
import {
  Badge,
  Button,
  ConfirmDialog,
  ErrorBanner,
  Page,
  Panel,
  PanelBody,
  PanelHeader,
  Tabs,
} from "../components/ui";

// Right-hand workspace tabs: configuration, preparation, its source-level
// outcomes, and the raw/canonical artifact reader.
type DatasetTab = "config" | "preparation" | "results" | "artifacts";

const DatasetsPage = () => {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  // Strategy configs for the preparation actors, discovered from the backend.
  const [actorConfigs, setActorConfigs] = useState<ActorConfigMap>({});
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // null selection === "create new".
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DatasetTab>("config");
  // When set, a delete confirmation is pending for the selected dataset.
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    let active = true;
    fetchDatasets()
      .then((data) => {
        if (active) setDatasets(data);
      })
      .catch((err) => {
        console.error("Failed to load datasets:", err);
        if (active) setError("Failed to load datasets");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // Preparation actor settings are plugin-declared, so the form can't render
  // until these arrive. A failure here is non-fatal: the dataset CRUD form
  // still works, only the preparation fields are missing.
  useEffect(() => {
    let active = true;
    fetchActorConfigs()
      .then((configs) => {
        if (active) setActorConfigs(configs);
      })
      .catch((err) =>
        console.error("Failed to load actor configs:", err)
      );
    return () => {
      active = false;
    };
  }, []);

  // Replace one dataset in place, keeping list order stable as its preparation
  // state changes.
  const handleDatasetChange = useCallback((updated: Dataset) => {
    setDatasets((prev) =>
      prev.map((d) => (d.id === updated.id ? updated : d))
    );
  }, []);

  const selectedDataset = useMemo(
    () => datasets.find((d) => d.id === selectedId) ?? null,
    [datasets, selectedId],
  );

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
      // list endpoint returns newest first, so prepend.
      setDatasets((prev) => [created, ...prev]);
      setSelectedId(created.id);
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
      setDatasets((prev) => prev.filter((d) => d.id !== selectedDataset.id));
      setSelectedId(null);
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
        !loading && (
          <Badge tone="neutral" mono>
            {datasets.length}
          </Badge>
        )
      }
      layout="workspace"
    >
      <div className="flex h-full min-h-0 flex-col gap-3">
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[18rem_1fr] xl:grid-cols-[20rem_1fr]">
          {/* Left: dataset registry. */}
          <Panel className="flex min-h-0 flex-col max-lg:max-h-80">
            <PanelHeader
              title="Registry"
              description={`${datasets.length} configured`}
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
              />
            </PanelBody>
          </Panel>

          {/* Right: configuration and preparation split into tabs. Preparation
              is only reachable once a dataset exists to prepare. */}
          <div className="flex min-h-0 min-w-0 flex-col">
            <Panel className="flex min-h-0 flex-col">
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
              <PanelBody className="min-h-0 flex-1 overflow-y-auto">
                {effectiveTab === "preparation" && selectedDataset ? (
                  <DatasetPreparationPanel
                    // Remount on selection change so the panel reloads its
                    // config instead of briefly showing the previous dataset's
                    // settings.
                    key={selectedDataset.id}
                    dataset={selectedDataset}
                    actorConfigs={actorConfigs}
                    onDatasetChange={handleDatasetChange}
                  />
                ) : effectiveTab === "results" && selectedDataset ? (
                  <DatasetPreparationResults
                    key={selectedDataset.id}
                    datasetId={selectedDataset.id}
                  />
                ) : effectiveTab === "artifacts" && selectedDataset ? (
                  <DatasetArtifactViewer
                    key={selectedDataset.id}
                    datasetId={selectedDataset.id}
                  />
                ) : (
                  <DatasetForm
                    dataset={selectedDataset}
                    onSubmit={handleSubmit}
                    onDelete={() => setConfirmingDelete(true)}
                    submitting={submitting}
                  />
                )}
              </PanelBody>
            </Panel>
          </div>
        </div>
      </div>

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
