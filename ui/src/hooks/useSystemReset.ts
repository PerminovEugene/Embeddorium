import { useState } from "react";
import { resetSystem, SystemReset } from "../api/system";

interface UseSystemReset {
  // The last completed reset, kept on screen so the user can read what went.
  result: SystemReset | null;
  // A reset that never reached the server (network, 4xx/5xx).
  error: string | null;
  running: boolean;
  run: () => Promise<void>;
  dismiss: () => void;
}

/**
 * Drives the workspace reset.
 *
 * A reset that runs but fails per-store still resolves with a report, so the
 * result and the error are separate: `error` means the call itself failed,
 * while `result.errors` means the wipe ran and some store refused.
 */
export function useSystemReset(): UseSystemReset {
  const [result, setResult] = useState<SystemReset | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const run = async () => {
    setRunning(true);
    setError(null);
    setResult(null);
    try {
      setResult(await resetSystem());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  };

  const dismiss = () => {
    setResult(null);
    setError(null);
  };

  return { result, error, running, run, dismiss };
}
