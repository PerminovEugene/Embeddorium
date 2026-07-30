import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  createIngestionPipelines,
  deleteIngestionPipeline,
  fetchIngestionPipelinePage,
  launchIngestionPipeline,
} from "../api/ingestionPipelines";
import { PageQuery } from "../api/pagination";
import { usePagedResource } from "../hooks/usePagedResource";
import { fetchAllProviders } from "../api/providers";
import { fetchAllDatasets } from "../api/datasets";
import { fetchActorConfigs } from "../api/actorConfigs";
import IngestionPipelineList from "../components/ingestion-pipelines/IngestionPipelineList";
import IngestionPipelineForm from "../components/ingestion-pipelines/IngestionPipelineForm";
import {
  ActorConfigMap,
  IngestionPipeline,
  IngestionPipelineFormValues,
} from "../components/ingestion-pipelines/types";
import { Provider } from "../components/providers/types";
import { Dataset } from "../components/datasets/types";
import StatusBadge from "../components/ingestion-pipelines/StatusBadge";
import IndexingRunsTab from "../components/indexing/IndexingRunsTab";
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
  SearchInput,
  Tabs,
  WorkspaceStack,
} from "../components/ui";

interface IngestionPipelinesTabProps {
  onCountChange: (count: number) => void;
}

const IngestionPipelinesTab = ({
  onCountChange,
}: IngestionPipelinesTabProps) => {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [actorConfigs, setActorConfigs] = useState<ActorConfigMap>({});
  const [submitting, setSubmitting] = useState(false);
  // Id of the pipeline whose launch/delete request is in flight, if any.
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // null selection === "create new"; a selected pipeline is shown read-only.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Pipeline awaiting a delete confirmation, if any.
  const [pendingDelete, setPendingDelete] = useState<IngestionPipeline | null>(
    null,
  );

  // The list is filtered, sorted and paged on the server, like every other
  // registry in the app — a launched run is never deleted automatically, so
  // this table only grows.
  const fetchPage = useCallback(
    (query: PageQuery, signal: AbortSignal) =>
      fetchIngestionPipelinePage(query, signal),
    [],
  );

  const {
    items: pipelines,
    setItems: setPipelines,
    total,
    loading,
    error: loadError,
    query,
    setQuery,
    limit,
    setLimit,
    offset,
    setOffset,
    reload,
  } = usePagedResource<IngestionPipeline>({
    fetchPage,
    pageSize: 25,
    initialSort: "createdAt",
    errorMessage: "Failed to load ingestion pipelines",
  });

  const selectedPipeline = useMemo(
    () => pipelines.find((p) => p.id === selectedId) ?? null,
    [pipelines, selectedId],
  );

  useEffect(() => {
    if (!loading) onCountChange(total);
  }, [loading, onCountChange, total]);

  const handleCreateNew = () => setSelectedId(null);

  // Providers/datasets/actor configs feed the form's selectors, and each one
  // is needed in full rather than a page at a time. A failure here is
  // non-fatal: the rest of the page still works without that selector.
  useEffect(() => {
    let active = true;
    Promise.all([
      fetchAllProviders().catch((err) => {
        console.error("Failed to load providers:", err);
        return [] as Provider[];
      }),
      fetchAllDatasets().catch((err) => {
        console.error("Failed to load datasets:", err);
        return [] as Dataset[];
      }),
      fetchActorConfigs().catch((err) => {
        console.error("Failed to load actor configs:", err);
        return {} as ActorConfigMap;
      }),
    ]).then(([providerData, datasetData, actorConfigData]) => {
      if (!active) return;
      setProviders(providerData);
      setDatasets(datasetData);
      setActorConfigs(actorConfigData);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (values: IngestionPipelineFormValues) => {
    setSubmitting(true);
    setError(null);
    try {
      // Creating fans out into one run per selected dataset. Refetch rather
      // than prepending: where the new rows land depends on the active filter,
      // sort and page.
      await createIngestionPipelines(values);
      reload();
    } catch (err) {
      console.error("Failed to create ingestion pipeline:", err);
      setError(
        err instanceof Error
          ? err.message
          : "Failed to create ingestion pipeline",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleLaunch = async (pipeline: IngestionPipeline) => {
    setBusyId(pipeline.id);
    setError(null);
    try {
      const updated = await launchIngestionPipeline(pipeline.id);
      setPipelines((prev) =>
        prev.map((p) => (p.id === updated.id ? updated : p)),
      );
    } catch (err) {
      console.error("Failed to launch pipeline:", err);
      setError(
        err instanceof Error ? err.message : "Failed to launch pipeline",
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (pipeline: IngestionPipeline) => {
    setPendingDelete(null);
    setBusyId(pipeline.id);
    setError(null);
    try {
      await deleteIngestionPipeline(pipeline.id);
      setPipelines((prev) => prev.filter((p) => p.id !== pipeline.id));
      // Drop the selection if we just removed the pipeline being viewed.
      setSelectedId((prev) => (prev === pipeline.id ? null : prev));
      // The row is gone from the page immediately, but `total` and the rest of
      // the page only come from the server.
      reload();
    } catch (err) {
      console.error("Failed to delete pipeline:", err);
      setError("Failed to delete pipeline");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <WorkspaceStack>
        {/* A failed mutation and a failed page load are both surfaced here; the
            load error clears itself on the next successful fetch, so only the
            mutation error gets a dismiss button. */}
        {(error || loadError) && (
          <ErrorBanner
            message={error ?? loadError ?? ""}
            onDismiss={error ? () => setError(null) : undefined}
          />
        )}

        <MasterDetail
          master={
            /* Left: live pipeline list with per-row launch/delete and status.
               Selecting a row opens it read-only. */
            <Panel className="flex min-h-0 flex-col">
              <PanelHeader
                title="Pipelines"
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
                    New pipeline
                  </Button>
                }
              />
              <PanelBody
                padding="none"
                className="flex min-h-0 flex-1 flex-col overflow-hidden"
              >
                <IngestionPipelineList
                  pipelines={pipelines}
                  selectedId={selectedId}
                  onSelect={(p) => setSelectedId(p.id)}
                  onLaunch={handleLaunch}
                  onDelete={setPendingDelete}
                  busyId={busyId}
                  loading={loading && pipelines.length === 0}
                  empty={
                    query.trim()
                      ? "No pipelines match this search."
                      : "No pipelines yet."
                  }
                  header={
                    <div className="border-b border-line p-2">
                      <SearchInput
                        value={query}
                        onValueChange={setQuery}
                        placeholder="Filter by name, status or dataset…"
                        aria-label="Filter pipelines"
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
                      itemLabel="pipeline"
                      loading={loading}
                    />
                  }
                />
              </PanelBody>
            </Panel>
          }
          detail={
            /* Right: a read-only view of the selected pipeline, or the create
               form when "create new" is active. */
            <Panel className="flex min-h-0 flex-col">
              <PanelHeader
                title={
                  selectedPipeline ? selectedPipeline.name : "New pipeline"
                }
                description={
                  selectedPipeline
                    ? "Saved configuration for this pipeline. Launched pipelines are immutable."
                    : "Compose a pipeline from datasets, providers and actor settings."
                }
                actions={
                  selectedPipeline && (
                    <StatusBadge status={selectedPipeline.status} />
                  )
                }
              />
              <PanelBody className="min-h-0 flex-1 overflow-y-auto">
                <IngestionPipelineForm
                  pipeline={selectedPipeline}
                  providers={providers}
                  datasets={datasets}
                  actorConfigs={actorConfigs}
                  onSubmit={handleSubmit}
                  submitting={submitting}
                  disabled={selectedPipeline !== null}
                />
              </PanelBody>
            </Panel>
          }
        />
      </WorkspaceStack>

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete pipeline"
        message={
          <>
            Delete{" "}
            <span className="font-mono text-ink">{pendingDelete?.name}</span>?
            This cannot be undone.
          </>
        }
        confirmLabel="Delete"
        busy={pendingDelete !== null && busyId === pendingDelete.id}
        onConfirm={() => {
          if (pendingDelete) void handleDelete(pendingDelete);
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </>
  );
};

type TabId = "pipelines" | "runs";

const TAB_IDS: TabId[] = ["pipelines", "runs"];

const DESCRIPTIONS: Record<TabId, string> = {
  pipelines:
    "Configure parsing, chunking and embedding pipelines for your datasets.",
  runs: "Status, progress and per-document results for launched indexing runs.",
};

const IndexingPage = () => {
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const active: TabId = TAB_IDS.includes(requested as TabId)
    ? (requested as TabId)
    : "pipelines";
  const [pipelineCount, setPipelineCount] = useState<number | null>(null);
  const [runCount, setRunCount] = useState<number | null>(null);
  const [runsLive, setRunsLive] = useState(false);

  const goToTab = useCallback(
    (id: string) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (id === "pipelines") next.delete("tab");
          else next.set("tab", id);
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  return (
    <Page
      title="Indexing"
      description={DESCRIPTIONS[active]}
      badge={
        active === "runs" && runsLive ? (
          <Badge tone="accent" dot>
            live
          </Badge>
        ) : active === "pipelines" && pipelineCount !== null ? (
          <Badge tone="neutral" mono>
            {pipelineCount}
          </Badge>
        ) : undefined
      }
      tabs={
        <Tabs
          tabs={[
            {
              id: "pipelines",
              label: "Pipelines",
              count: pipelineCount || undefined,
            },
            {
              id: "runs",
              label: "Indexing Runs",
              count: runCount || undefined,
            },
          ]}
          activeId={active}
          onChange={goToTab}
          className="border-b-0"
        />
      }
      layout={active === "pipelines" ? "workspace" : "document"}
    >
      <div hidden={active !== "pipelines"} className="h-full">
        <IngestionPipelinesTab onCountChange={setPipelineCount} />
      </div>
      {active === "runs" && (
        <IndexingRunsTab
          onCountChange={setRunCount}
          onPollingChange={setRunsLive}
        />
      )}
    </Page>
  );
};

export default IndexingPage;
