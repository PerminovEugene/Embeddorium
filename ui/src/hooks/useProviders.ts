import { useCallback, useEffect, useState } from "react";
import {
  createProvider,
  deleteProvider,
  fetchProviderConfigs,
  fetchProviders,
  ProviderRuntime,
  updateProvider,
} from "../api/providers";
import {
  Provider,
  ProviderFormValues,
  ProviderTypeConfig,
} from "../components/providers/types";
import { PageQuery } from "../api/pagination";
import { usePagedResource } from "./usePagedResource";

interface UseProvidersResult {
  providers: Provider[];
  providerConfigs: ProviderTypeConfig[];
  // Providers matching the current filter, across all pages.
  total: number;
  query: string;
  setQuery: (next: string) => void;
  // Registry facets, applied server-side alongside the text filter.
  modelType: string | null;
  setModelType: (next: string | null) => void;
  runtime: ProviderRuntime | null;
  setRuntime: (next: ProviderRuntime | null) => void;
  limit: number;
  setLimit: (next: number) => void;
  offset: number;
  setOffset: (next: number) => void;
  loading: boolean;
  // Non-null when the initial load failed; the page renders an ErrorState.
  loadError: string | null;
  // Non-null when a save/delete failed; the page renders a dismissable banner.
  actionError: string | null;
  clearActionError: () => void;
  submitting: boolean;
  reload: () => void;
  // Resolve to the saved provider, or null when the request failed.
  save: (
    id: string | null,
    values: ProviderFormValues
  ) => Promise<Provider | null>;
  remove: (id: string) => Promise<boolean>;
}

const message = (err: unknown, fallback: string) =>
  err instanceof Error ? err.message : fallback;

/**
 * Owns provider list/config loading and mutations, keeping the page component
 * free of fetch plumbing.
 */
export function useProviders(): UseProvidersResult {
  const [providerConfigs, setProviderConfigs] = useState<ProviderTypeConfig[]>(
    []
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [modelType, setModelTypeValue] = useState<string | null>(null);
  const [runtime, setRuntimeValue] = useState<ProviderRuntime | null>(null);

  const fetchPage = useCallback(
    (query: PageQuery, signal: AbortSignal) =>
      fetchProviders({ ...query, modelType, runtime }, signal),
    [modelType, runtime],
  );

  const {
    items: providers,
    setItems: setProviders,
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
  } = usePagedResource<Provider>({
    fetchPage,
    pageSize: 25,
    initialSort: "createdAt",
    errorMessage: "Failed to load providers",
  });

  // The provider-type configs are a bounded plugin registry, not a list — they
  // load once and are not paged.
  useEffect(() => {
    let active = true;
    fetchProviderConfigs()
      .then((configData) => {
        if (active) setProviderConfigs(configData);
      })
      .catch((err: unknown) =>
        console.error("Failed to load provider configs:", err),
      );
    return () => {
      active = false;
    };
  }, []);

  const save = useCallback(
    async (id: string | null, values: ProviderFormValues) => {
      setSubmitting(true);
      setActionError(null);
      try {
        if (id) {
          const updated = await updateProvider(id, values);
          setProviders((prev) =>
            prev.map((p) => (p.id === id ? updated : p))
          );
          return updated;
        }
        const created = await createProvider(values);
        // Refetch: where the new row lands depends on the active sort, filter
        // and page, none of which a local prepend would respect.
        reload();
        return created;
      } catch (err: unknown) {
        setActionError(message(err, "Failed to save provider"));
        return null;
      } finally {
        setSubmitting(false);
      }
    },
    [setProviders, reload]
  );

  const remove = useCallback(async (id: string) => {
    setSubmitting(true);
    setActionError(null);
    try {
      await deleteProvider(id);
      // Refetch so the page backfills and `total` stays accurate.
      reload();
      return true;
    } catch (err: unknown) {
      setActionError(message(err, "Failed to delete provider"));
      return false;
    } finally {
      setSubmitting(false);
    }
  }, [reload]);

  // Narrowing a facet changes which rows exist, so the old page number no
  // longer refers to anything the reader was looking at.
  const setModelType = useCallback(
    (next: string | null) => {
      setModelTypeValue(next);
      setOffset(0);
    },
    [setOffset],
  );

  const setRuntime = useCallback(
    (next: ProviderRuntime | null) => {
      setRuntimeValue(next);
      setOffset(0);
    },
    [setOffset],
  );

  return {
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
    clearActionError: useCallback(() => setActionError(null), []),
    submitting,
    reload,
    save,
    remove,
  };
}
