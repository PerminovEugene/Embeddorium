import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useProviders } from "../hooks/useProviders";
import { ProviderRegistry } from "../components/providers/ProviderRegistry";
import { ProviderDetail } from "../components/providers/ProviderDetail";
import { ProviderFormValues } from "../components/providers/types";
import {
  Badge,
  ConfirmDialog,
  ErrorBanner,
  ErrorState,
  MasterDetail,
  Page,
  Panel,
  PanelHeader,
  WorkspaceStack,
} from "../components/ui";

/**
 * Providers workbench: searchable registry on the left, sectioned detail form
 * on the right.
 *
 * The selected provider is held in the URL (`?provider=<id>`) so a specific
 * provider can be linked to — the command palette relies on this.
 */
const ProvidersPage = () => {
  const {
    providers,
    providerConfigs,
    total,
    query,
    setQuery,
    modelType,
    setModelType,
    runtime,
    setRuntime,
    limit,
    setLimit,
    offset,
    setOffset,
    loading,
    loadError,
    actionError,
    clearActionError,
    submitting,
    reload,
    save,
    remove,
  } = useProviders();

  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get("provider");
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const selectedProvider = useMemo(
    () => providers.find((p) => p.id === selectedId) ?? null,
    [providers, selectedId],
  );

  // Drop a stale ?provider= id (deleted row, or a bad link) once loading is
  // done, so the page doesn't sit on a selection that no longer resolves.
  useEffect(() => {
    if (loading || !selectedId || selectedProvider) return;
    setSearchParams({}, { replace: true });
  }, [loading, selectedId, selectedProvider, setSearchParams]);

  const select = (id: string | null) =>
    setSearchParams(id ? { provider: id } : {}, { replace: true });

  const handleSubmit = async (values: ProviderFormValues) => {
    const saved = await save(selectedProvider?.id ?? null, values);
    if (saved) select(saved.id);
  };

  const handleDelete = async () => {
    if (!selectedProvider) return;
    const ok = await remove(selectedProvider.id);
    setConfirmingDelete(false);
    if (ok) select(null);
  };

  return (
    <Page
      title="Providers"
      description="Embedding, reranking and cross-encoder providers available to pipelines and search."
      badge={
        !loading && (
          <Badge tone="neutral" mono>
            {providers.length}
          </Badge>
        )
      }
      layout="workspace"
    >
      <WorkspaceStack>
        {actionError && (
          <ErrorBanner message={actionError} onDismiss={clearActionError} />
        )}

        {loadError ? (
          <Panel className="flex-1">
            <ErrorState
              title="Could not load providers"
              message={loadError}
              onRetry={reload}
            />
          </Panel>
        ) : (
          <MasterDetail
            master={
              <Panel className="flex min-h-0 flex-col">
                <ProviderRegistry
                  providers={providers}
                  providerConfigs={providerConfigs}
                  selectedId={selectedId}
                  onSelect={(p) => select(p.id)}
                  onCreateNew={() => select(null)}
                  creating={selectedId === null}
                  loading={loading}
                  total={total}
                  query={query}
                  onQueryChange={setQuery}
                  modelType={modelType}
                  onModelTypeChange={setModelType}
                  runtime={runtime}
                  onRuntimeChange={setRuntime}
                  limit={limit}
                  onLimitChange={setLimit}
                  offset={offset}
                  onOffsetChange={setOffset}
                />
              </Panel>
            }
            detail={
              <Panel className="flex max-h-full min-h-0 flex-col">
                <PanelHeader
                  title={
                    selectedProvider ? selectedProvider.name : "New provider"
                  }
                  description={
                    selectedProvider
                      ? "Edit this provider's connection and model configuration."
                      : "Configure a new provider from the available adapters."
                  }
                />
                <ProviderDetail
                  // Remount on selection change so the form re-seeds cleanly.
                  key={selectedProvider?.id ?? "new"}
                  provider={selectedProvider}
                  providerConfigs={providerConfigs}
                  onSubmit={handleSubmit}
                  onDelete={() => setConfirmingDelete(true)}
                  onCancel={() => select(null)}
                  submitting={submitting}
                />
              </Panel>
            }
          />
        )}
      </WorkspaceStack>

      <ConfirmDialog
        open={confirmingDelete}
        title="Delete provider"
        message={
          <>
            Delete{" "}
            <span className="font-mono text-ink">{selectedProvider?.name}</span>
            ? Pipelines and searches referencing it will no longer resolve. This
            cannot be undone.
          </>
        }
        confirmLabel="Delete provider"
        busy={submitting}
        onConfirm={handleDelete}
        onCancel={() => setConfirmingDelete(false)}
      />
    </Page>
  );
};

export default ProvidersPage;
