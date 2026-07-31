import { useEffect, useRef, useState } from "react";

/**
 * Re-runs `onTick` on a fixed interval while `active`, and reports which poll
 * window is currently open.
 *
 * The returned cycle counter increments when polling starts and on every tick;
 * feeding it to `PollCountdown` as a key restarts the countdown animation so
 * the bar always tracks the next refresh.
 *
 * `onTick` is held in a ref, so a caller may pass an inline closure without
 * restarting the interval on every render — only `active` and `intervalMs` do
 * that. Polling stops as soon as `active` goes false, which is what keeps a
 * finished run from being polled forever.
 */
export interface PollingOptions {
  /** Poll only while this is true — e.g. a run is still in progress. */
  active: boolean;
  intervalMs: number;
  onTick: () => void;
}

export function usePolling({
  active,
  intervalMs,
  onTick,
}: PollingOptions): number {
  const [cycle, setCycle] = useState(0);

  const tick = useRef(onTick);
  useEffect(() => {
    tick.current = onTick;
  }, [onTick]);

  useEffect(() => {
    if (!active) return;
    // Open the first poll window immediately; the data on screen was just
    // fetched, so the tick itself waits for the first interval.
    setCycle((c) => c + 1);
    const id = setInterval(() => {
      setCycle((c) => c + 1);
      tick.current();
    }, intervalMs);
    return () => clearInterval(id);
  }, [active, intervalMs]);

  return cycle;
}

/**
 * Runs `onChange` whenever `token` changes — but never on mount, where the
 * component has just fetched for itself.
 *
 * This is the receiving half of a poll owned further up the tree: the parent
 * turns its poll cycle (and anything else worth re-reading for, such as a run
 * reaching a terminal state) into one token, and each view below refreshes
 * whatever it holds.
 */
export function useRefreshOn(
  token: string | null,
  onChange: () => void,
): void {
  const previous = useRef(token);
  const handler = useRef(onChange);
  useEffect(() => {
    handler.current = onChange;
  }, [onChange]);

  useEffect(() => {
    if (previous.current === token) return;
    previous.current = token;
    handler.current();
  }, [token]);
}
