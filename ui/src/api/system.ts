import { SERVER_URL } from "../components/consts";

// Client for the backend's own liveness endpoint (GET /health).
//
// This is the ONLY operational signal the API exposes. There are no endpoints
// for host CPU/memory/disk, nor per-dependency probes for Qdrant, Postgres or
// RabbitMQ, so the shell reports API reachability and nothing more. Anything
// richer would have to be invented, and an invented health indicator is worse
// than none on a tool people use to decide whether their stack is up.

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
