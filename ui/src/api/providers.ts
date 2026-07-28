import { SERVER_URL } from "../components/consts";
import {
  collectAllPages,
  Page,
  PageQuery,
  pageSearchParams,
} from "./pagination";
import {
  DiscoveredModel,
  Provider,
  ProviderConfigValue,
  ProviderFormValues,
  ProviderTypeConfig,
} from "../components/providers/types";

const BASE = `${SERVER_URL}/providers`;
const JSON_HEADERS = { "Content-Type": "application/json" };

/** FastAPI reports failures as `{"detail": "..."}`; show that, not the envelope. */
function detailOf(body: string): string {
  try {
    const parsed = JSON.parse(body) as { detail?: unknown };
    if (typeof parsed.detail === "string") return parsed.detail;
  } catch {
    // Not JSON (a proxy error page, an empty body) — fall back to the raw text.
  }
  return body;
}

async function parse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const detail = detailOf(await res.text().catch(() => ""));
    throw new Error(`Request failed (${res.status})${detail ? `: ${detail}` : ""}`);
  }
  return res.json() as Promise<T>;
}

export type ProviderRuntime = "builtin" | "remote";

export interface ProviderQuery extends PageQuery {
  // Capability facet — the model type a provider serves.
  modelType?: string | null;
  // Runtime facet — resolved server-side from the provider plugin registry,
  // since whether an adapter runs in-process is not a column on the row.
  runtime?: ProviderRuntime | null;
}

export async function fetchProviders(
  { modelType, runtime, ...page }: ProviderQuery = {},
  signal?: AbortSignal,
): Promise<Page<Provider>> {
  const params = pageSearchParams(page);
  if (modelType) params.set("modelType", modelType);
  if (runtime) params.set("runtime", runtime);
  return parse<Page<Provider>>(
    await fetch(`${BASE}?${params}`, { signal }),
  );
}

// For provider pickers (run launcher, search form) that need every option.
export async function fetchAllProviders(): Promise<Provider[]> {
  return collectAllPages<Provider>((query) => fetchProviders(query));
}

export async function fetchProviderConfigs(): Promise<ProviderTypeConfig[]> {
  return parse<ProviderTypeConfig[]>(await fetch(`${BASE}/configs`));
}

/**
 * Ask the server which models the provider described by `config` is serving.
 *
 * Sends the connection values currently in the form — not a provider id — so a
 * scan works before the provider is saved and reflects an edited URL. POST
 * because that config can carry an API key.
 */
export async function discoverProviderModels(
  providerType: string,
  config: Record<string, ProviderConfigValue>,
): Promise<DiscoveredModel[]> {
  return parse<DiscoveredModel[]>(
    await fetch(`${BASE}/discover-models`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ providerType, config }),
    }),
  );
}

export async function createProvider(
  values: ProviderFormValues,
): Promise<Provider> {
  return parse<Provider>(
    await fetch(BASE, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(values),
    }),
  );
}

export async function updateProvider(
  id: string,
  values: ProviderFormValues,
): Promise<Provider> {
  return parse<Provider>(
    await fetch(`${BASE}/${id}`, {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify(values),
    }),
  );
}

export async function deleteProvider(id: string): Promise<void> {
  const res = await fetch(`${BASE}/${id}`, { method: "DELETE" });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Delete failed (${res.status})${detail ? `: ${detail}` : ""}`);
  }
}
