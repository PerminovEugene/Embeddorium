import { useCallback, useRef, useState } from "react";
import { discoverProviderModels } from "../api/providers";
import {
  DiscoveredModel,
  ProviderConfigValue,
} from "../components/providers/types";

interface UseModelScanResult {
  // null until a scan has succeeded; [] means "scanned, server serves nothing".
  models: DiscoveredModel[] | null;
  scanning: boolean;
  error: string | null;
  scan: (
    providerType: string,
    config: Record<string, ProviderConfigValue>
  ) => void;
  // Drops stale results — the connection they were read from has changed.
  clear: () => void;
}

/**
 * Runs one provider model scan at a time, on demand.
 *
 * A scan is a foreground round-trip to a third-party server that can be slow or
 * refuse the connection, so it never blocks the form: the result is advisory,
 * and a failure is reported next to the button while the typed-in model name
 * stays exactly as it was.
 */
export function useModelScan(): UseModelScanResult {
  const [models, setModels] = useState<DiscoveredModel[] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Only the newest scan may write state — switching provider type mid-flight
  // must not repaint the list with the previous server's models.
  const request = useRef(0);

  const scan = useCallback(
    (providerType: string, config: Record<string, ProviderConfigValue>) => {
      const token = ++request.current;
      setScanning(true);
      setError(null);
      discoverProviderModels(providerType, config)
        .then((found) => {
          if (request.current === token) setModels(found);
        })
        .catch((err: unknown) => {
          if (request.current !== token) return;
          setModels(null);
          setError(err instanceof Error ? err.message : "Model scan failed");
        })
        .finally(() => {
          if (request.current === token) setScanning(false);
        });
    },
    []
  );

  const clear = useCallback(() => {
    request.current += 1;
    setModels(null);
    setError(null);
    setScanning(false);
  }, []);

  return { models, scanning, error, scan, clear };
}
