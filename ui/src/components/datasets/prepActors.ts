import {
  ActorConfigMap,
  ActorDef,
  SettingField,
  strategyFields,
} from "../actor-settings/types";
import { DatasetSourceType } from "./types";

// The source-preparation chain, owned by the Dataset. These actors turn
// configured sources into the canonical parsed documents a pipeline later
// indexes; they produce no chunks, embeddings or vector collections.
//
// These used to live on the ingestion-pipeline form. They belong here because
// the corpus is the dataset's: changing any of these settings invalidates the
// prepared documents (the server resets the dataset to "not_prepared"), whereas
// changing a pipeline's chunk/embed config never does.

const validateSource: ActorDef = {
  key: "validate_source",
  name: "validate_source",
  description:
    "Dedup + origin gate; normalizes the source, creates a crawl target, enqueues fetch. Discovered links loop back here.",
  settings: [],
};

const fetchSource: ActorDef = {
  key: "fetch_source",
  name: "fetch_source",
  description:
    "Fetches the source (URL over TLS or local file), classifies failures, rejects unsupported content types, stores the raw fetch + provenance.",
  settings: [],
};

const filterDocuments: ActorDef = {
  key: "filter_documents",
  name: "filter_documents",
  description:
    "Classifies each document with include/exclude keyword lists; non-matching (or excluded) documents are skipped.",
  settings: [],
};

const parseSource: ActorDef = {
  key: "parse_source",
  name: "parse_source",
  description:
    "Picks a parser by content type, extracts normalized text, saves the canonical Document with metadata/hashes.",
  settings: [],
};

const scheduleDiscoveredLinks: ActorDef = {
  key: "schedule_discovered_links",
  name: "schedule_discovered_links",
  description:
    "Schedules persisted links back to the frontier, then marks the target processed.",
  settings: [],
};

// Web crawl chain. Link scheduling only applies to a crawl, so local datasets
// omit it.
const WEB_CHAIN: ActorDef[] = [
  validateSource,
  fetchSource,
  filterDocuments,
  parseSource,
  scheduleDiscoveredLinks,
];

// Local file chain.
const LOCAL_CHAIN: ActorDef[] = [
  validateSource,
  fetchSource,
  filterDocuments,
  parseSource,
];

// Which strategy's fields each preparation actor renders. "bySourceType"
// resolves web/local from the dataset; a literal name selects that strategy.
const PREP_STRATEGIES: Record<string, "bySourceType" | string> = {
  validate_source: "bySourceType",
  fetch_source: "bySourceType",
  parse_source: "content_type",
  filter_documents: "keyword",
};

// The preparation chain for a dataset of the given source type.
export function prepActorChain(sourceType: DatasetSourceType): ActorDef[] {
  return sourceType === "web" ? WEB_CHAIN : LOCAL_CHAIN;
}

// schedule_discovered_links has no plugin registry behind it, so its crawl
// scope knobs are declared here rather than discovered from /actor-configs.
const DISCOVERED_LINKS_FIELDS: SettingField[] = [
  {
    key: "follow_child_links",
    label: "Follow child links",
    type: "checkbox",
    default: true,
    description:
      "When off, discovered links are recorded but never crawled — preparation stops at the seed URL.",
  },
  {
    key: "follow_cross_domain",
    label: "Follow cross-domain links",
    type: "checkbox",
    default: false,
  },
  { key: "max_depth", label: "Max depth", type: "number", default: 3, min: 1 },
];

// Resolve one preparation actor's fields for a dataset of the given source
// type. Plugin-backed actors take their fields from GET /actor-configs (so the
// keys match what the backend stores verbatim); schedule_discovered_links uses
// its locally declared fields.
export function prepActorFields(
  actorConfigs: ActorConfigMap,
  actorKey: string,
  sourceType: DatasetSourceType
): SettingField[] {
  if (actorKey === "schedule_discovered_links") return DISCOVERED_LINKS_FIELDS;
  const selector = PREP_STRATEGIES[actorKey];
  if (!selector) return [];
  const strategy = selector === "bySourceType" ? sourceType : selector;
  return strategyFields(actorConfigs, actorKey, strategy);
}
