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
import { Dataset, DatasetFormValues } from "../components/datasets/types";
import { ActorConfigMap } from "../components/actor-settings/types";
import { Plus } from "lucide-react";
import {
  Badge,
  Button,
  ErrorBanner,
  Page,
  Panel,
  PanelBody,
  PanelHeader,
} from "../components/ui";

const DatasetsPage = () => {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  // Strategy configs for the preparation actors, discovered from the backend.
  const [actorConfigs, setActorConfigs] = useState<ActorConfigMap>({});
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // null selection === "create new".
  const [selectedId, setSelectedId] = useState<string | null>(null);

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

  const handleCreateNew = () => setSelectedId(null);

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
    if (!window.confirm(`Delete dataset "${selectedDataset.name}"?`)) return;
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
      actions={
        <Button
          variant={selectedId === null ? "primary" : "secondary"}
          icon={<Plus size={12} />}
          onClick={handleCreateNew}
        >
          New dataset
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        {error && <ErrorBanner message={error} onDismiss={() => setError(null)} />}

        <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-[18rem_1fr] xl:grid-cols-[20rem_1fr]">
          {/* Left: dataset registry. */}
          <Panel className="lg:sticky lg:top-0">
            <PanelHeader title="Registry" description={`${datasets.length} configured`} />
            <PanelBody padding="none">
              <DatasetList
                datasets={datasets}
                selectedId={selectedId}
                onSelect={(d) => setSelectedId(d.id)}
                loading={loading}
              />
            </PanelBody>
          </Panel>

          {/* Right: form prefilled by the selection, or empty for "create new",
              plus the preparation workflow for an existing dataset. */}
          <div className="flex min-w-0 flex-col gap-3">
            <Panel>
              <PanelHeader
                title={selectedDataset ? selectedDataset.name : "New dataset"}
                description={
                  selectedDataset
                    ? "Source configuration for this dataset."
                    : "Register a new local or web source."
                }
              />
              <PanelBody>
                <DatasetForm
                  dataset={selectedDataset}
                  onSubmit={handleSubmit}
                  onDelete={handleDelete}
                  submitting={submitting}
                />
              </PanelBody>
            </Panel>

            {selectedDataset && (
              <Panel>
                <PanelHeader
                  title="Preparation"
                  description="Parse and chunk this dataset into an indexable corpus."
                />
                <PanelBody>
                  <DatasetPreparationPanel
                    // Remount on selection change so the panel reloads its
                    // config instead of briefly showing the previous dataset's
                    // settings.
                    key={selectedDataset.id}
                    dataset={selectedDataset}
                    actorConfigs={actorConfigs}
                    onDatasetChange={handleDatasetChange}
                  />
                </PanelBody>
              </Panel>
            )}
          </div>
        </div>
      </div>
    </Page>
  );
};

export default DatasetsPage;
