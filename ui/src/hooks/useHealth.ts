import { useEffect, useState } from "react";
import { fetchHealth, HealthState } from "../api/system";

// How often the shell re-checks the API. Slow enough to be invisible in the
// network log, fast enough that a restarted backend shows up on its own.
const POLL_MS = 15_000;

/** Polls the backend's /health endpoint for the shell's status indicator. */
export function useHealth(): HealthState {
  const [state, setState] = useState<HealthState>("checking");

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const check = async () => {
      const next = await fetchHealth(controller.signal);
      if (active) setState(next);
    };

    void check();
    const timer = window.setInterval(() => void check(), POLL_MS);

    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, []);

  return state;
}
