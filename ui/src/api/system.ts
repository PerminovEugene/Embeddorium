import { SERVER_URL } from "../components/consts";

// Client for the backend's system endpoints: the liveness probe (GET /health)
// and the workspace reset (POST /system/reset).
//
// /health is the ONLY operational signal the API exposes. There are no
// endpoints for host CPU/memory/disk, nor per-dependency probes for Qdrant,
// Postgres or RabbitMQ, so the shell reports API reachability and nothing more.
// Anything richer would have to be invented, and an invented health indicator
// is worse than none on a tool people use to decide whether their stack is up.

export type HealthState = "healthy" | "unreachable" | "checking";

export async function fetchHealth(signal?: AbortSignal): Promise<HealthState> {
  try {
    const res = await fetch(`${SERVER_URL}/health`, { signal });
    if (!res.ok) return "unreachable";
    const body = (await res.json()) as { status?: string };
    return body.status === "healthy" ? "healthy" : "unreachable";
  } catch {
    // Network error, CORS failure or abort — from the UI's point of view the
    // API is simply not answering.
    return "unreachable";
  }
}

// One backing store's share of a reset. `removed` counts whatever that store
// measures in — rows, collections, messages, paths — and `names` lists what was
// cleared. `error` is set instead when that store could not be reached; the
// other stores are still wiped, which is why this is per-store and not one flag.
export interface StoreWipe {
  removed: number;
  names: string[];
  error: string | null;
}

export interface SystemReset {
  postgres: StoreWipe;
  qdrant: StoreWipe;
  rabbitmq: StoreWipe;
  files: StoreWipe;
  // Flattened store failures ("Qdrant: connection refused"), empty when the
  // reset was clean.
  errors: string[];
}

/**
 * Delete every dataset, pipeline, vector, queued message and artifact.
 *
 * Irreversible, and the endpoint refuses a body without `confirm`, so only call
 * this behind a confirmation the user has actually seen.
 */
export async function resetSystem(): Promise<SystemReset> {
  const res = await fetch(`${SERVER_URL}/system/reset`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ confirm: true }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(
      `Reset failed (${res.status})${detail ? `: ${detail}` : ""}`,
    );
  }
  return (await res.json()) as SystemReset;
}
