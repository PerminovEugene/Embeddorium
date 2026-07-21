import { useCallback, useEffect, useState } from "react";
import {
  createProvider,
  deleteProvider,
  fetchProviderConfigs,
  fetchProviders,
  updateProvider,
} from "../api/providers";
import {
  Provider,
  ProviderFormValues,
  ProviderTypeConfig,
} from "../components/providers/types";

interface UseProvidersResult {
  providers: Provider[];
  providerConfigs: ProviderTypeConfig[];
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
  const [providers, setProviders] = useState<Provider[]>([]);
  const [providerConfigs, setProviderConfigs] = useState<ProviderTypeConfig[]>(
    []
  );
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    Promise.all([fetchProviders(), fetchProviderConfigs()])
      .then(([providerData, configData]) => {
        if (!active) return;
        setProviders(providerData);
        setProviderConfigs(configData);
      })
      .catch((err: unknown) => {
        if (active) setLoadError(message(err, "Failed to load providers"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadToken]);

  const reload = useCallback(() => setReloadToken((t) => t + 1), []);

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
        // The list endpoint returns newest first, so a new row goes on top.
        setProviders((prev) => [created, ...prev]);
        return created;
      } catch (err: unknown) {
        setActionError(message(err, "Failed to save provider"));
        return null;
      } finally {
        setSubmitting(false);
      }
    },
    []
  );

  const remove = useCallback(async (id: string) => {
    setSubmitting(true);
    setActionError(null);
    try {
      await deleteProvider(id);
      setProviders((prev) => prev.filter((p) => p.id !== id));
      return true;
    } catch (err: unknown) {
      setActionError(message(err, "Failed to delete provider"));
      return false;
    } finally {
      setSubmitting(false);
    }
  }, []);

  return {
    providers,
    providerConfigs,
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
