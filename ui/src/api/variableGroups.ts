import { SERVER_URL } from "../components/consts";
import {
  collectAllPages,
  Page,
  PageQuery,
  pageSearchParams,
} from "./pagination";

// REST client for reusable variable groups (GET/POST/PUT/DELETE
// /variable-groups). A variable group is a named, positional set of template
// values ({{0}}, {{1}}, …) that Search/Compare queries can be filled with, so a
// substitution set ("book reviews" → good, bad) can be saved once and reused.

const JSON_HEADERS = { "Content-Type": "application/json" };

async function parse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    let message = `Request failed (${res.status})`;
    try {
      const parsed = JSON.parse(detail);
      if (parsed?.detail) message = parsed.detail;
    } catch {
      if (detail) message = `${message}: ${detail}`;
    }
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export interface VariableGroup {
  id: string;
  name: string;
  // Positional: values[0] fills {{0}}, values[1] fills {{1}}, …
  values: string[];
  createdAt: string | null;
  updatedAt: string | null;
}

export async function fetchVariableGroups(
  query: PageQuery = {},
  signal?: AbortSignal,
): Promise<Page<VariableGroup>> {
  return parse<Page<VariableGroup>>(
    await fetch(`${SERVER_URL}/variable-groups?${pageSearchParams(query)}`, {
      signal,
    }),
  );
}

// For the search form's "load a saved group" picker, which needs every group.
export async function fetchAllVariableGroups(): Promise<VariableGroup[]> {
  return collectAllPages<VariableGroup>((query) => fetchVariableGroups(query));
}

export async function createVariableGroup(
  name: string,
  values: string[],
): Promise<VariableGroup> {
  return parse<VariableGroup>(
    await fetch(`${SERVER_URL}/variable-groups`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ name, values }),
    }),
  );
}

export async function updateVariableGroup(
  id: string,
  name: string,
  values: string[],
): Promise<VariableGroup> {
  return parse<VariableGroup>(
    await fetch(`${SERVER_URL}/variable-groups/${id}`, {
      method: "PUT",
      headers: JSON_HEADERS,
      body: JSON.stringify({ name, values }),
    }),
  );
}

export async function deleteVariableGroup(id: string): Promise<void> {
  const res = await fetch(`${SERVER_URL}/variable-groups/${id}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Request failed (${res.status})${detail ? `: ${detail}` : ""}`);
  }
}
