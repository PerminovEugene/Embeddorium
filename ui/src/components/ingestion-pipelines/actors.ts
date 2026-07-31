import { SelectOption } from "../common/Select";
import { options as SIMILARITY_OPTIONS } from "../consts";
import {
  ActorConfigMap,
  ActorDef,
  SettingField,
  strategyFields,
} from "../actor-settings/types";

// The indexing half of the pipeline. A pipeline turns an already-prepared
// Dataset corpus into a vector index, so its actor chain covers chunking,
// embedding and vector storage only.
//
// Source preparation — validate_source, fetch_source, filter_documents,
// parse_source (including parser selection) and schedule_discovered_links — is
// owned by the Dataset and configured on the datasets page; see
// components/datasets/prepActors.ts. Those settings are persisted on
// `datasets.prep_config` and are deliberately absent here: the create-run
// endpoint ignores them, so offering them on this form would let a user
// configure a parser that never runs.

// Chunker used when none is selected / recorded. Must match the backend
// registry's DEFAULT_CHUNKER (backend/plugins/chunkers/registry.py).
export const DEFAULT_CHUNKER = "text_markdown";

const similaritySelectOptions: SelectOption[] = SIMILARITY_OPTIONS.map((o) => ({
  value: o.id,
  label: o.label,
}));

// The chunk_document actor's settings are NOT static: the chunker options and
// their per-chunker fields are discovered from the backend at runtime and
// injected by the form via `chunkDocumentFields`. The base def carries no
// settings; the form replaces them for this actor key.
const chunkDocument: ActorDef = {
  key: "chunk_document",
  name: "Chunk document",
  description:
    "Splits a prepared document's canonical text into chunks, using the selected chunker.",
  settings: [],
};

const scheduleEmbeddings: ActorDef = {
  key: "schedule_embeddings",
  name: "Schedule embeddings",
  description: "Emits one embedding job per batch of chunks.",
  settings: [
    { key: "batch_size", label: "Batch size", type: "number", default: 32, min: 1 },
  ],
};

// embed_chunks' provider field is plugin-described (backend/plugins/embed_chunks
// "standard" strategy → a required provider_id field) and injected by the form
// via embedChunksFields; the base def carries no settings. The similarity field
// is appended there — it is a vector_store concern, not an embed plugin field.
const embedChunks: ActorDef = {
  key: "embed_chunks",
  name: "Embed chunks",
  description:
    "Embeds each chunk and writes the vector to Qdrant, keyed by the chunk id.",
  settings: [],
};

// The stored value of the embedding-provider field is the provider's id. Used
// as a fallback when the backend config hasn't loaded yet so the required
// picker still renders.
const FALLBACK_PROVIDER_FIELD: SettingField = {
  key: "provider",
  label: "Embedding provider",
  type: "provider",
  default: "",
};

// Similarity is chosen inside embed_chunks but persisted under vector_store, so
// it is not an embed plugin field; it is appended to the actor's form here.
const SIMILARITY_FIELD: SettingField = {
  key: "similarity",
  label: "Similarity",
  type: "select",
  options: similaritySelectOptions,
  default: similaritySelectOptions[0]?.value ?? "cosine",
};

// The indexing chain, in execution order. Unlike preparation this does not vary
// by dataset source type — indexing reads canonical documents, which look the
// same whether they came from a crawl or from local files.
const INDEX_CHAIN: ActorDef[] = [
  chunkDocument,
  scheduleEmbeddings,
  embedChunks,
];

// The actor chain a pipeline configures.
export function indexingActorChain(): ActorDef[] {
  return INDEX_CHAIN;
}

// The discovered chunkers are chunk_document's strategies in the unified
// GET /actor-configs payload (they share the strategy-config shape).
function chunkStrategies(actorConfigs: ActorConfigMap) {
  return actorConfigs["chunk_document"] ?? [];
}

// Build the chunk_document actor's settings for the currently-selected chunker:
// a "chunker" picker (options from the discovered plugins) followed by that
// chunker's own declared fields. Falls back to the default chunker when the
// selection is unknown (e.g. the list is still loading).
export function chunkDocumentFields(
  actorConfigs: ActorConfigMap,
  selected: string
): SettingField[] {
  const chunkers = chunkStrategies(actorConfigs);
  const chunkerField: SettingField = {
    key: "chunker",
    label: "Chunker",
    type: "select",
    options: chunkers.map((c) => ({ value: c.name, label: c.label || c.name })),
    default: DEFAULT_CHUNKER,
  };
  return [
    chunkerField,
    ...strategyFields(actorConfigs, "chunk_document", selected),
  ];
}

// The selected chunker's free-text restrictions, for display under the actor
// description. Empty string when none / not found.
export function chunkerRestrictions(
  actorConfigs: ActorConfigMap,
  selected: string
): string {
  return (
    chunkStrategies(actorConfigs).find((c) => c.name === selected)
      ?.restrictions ?? ""
  );
}

// Build the embed_chunks actor's settings: the plugin-described provider field
// (from the "standard" strategy) followed by the similarity field. Falls back
// to a hardcoded provider picker while the backend config is still loading, so
// the required field always renders.
export function embedChunksFields(
  actorConfigs: ActorConfigMap
): SettingField[] {
  const pluginFields = strategyFields(actorConfigs, "embed_chunks", "standard");
  const providerFields =
    pluginFields.length > 0 ? pluginFields : [FALLBACK_PROVIDER_FIELD];
  return [...providerFields, SIMILARITY_FIELD];
}
