// A dataset is the reusable corpus boundary. It owns its sources and
// everything about turning them into canonical parsed documents: validation,
// fetching, filtering, parsing and discovered-link handling. Pipelines index
// the documents a dataset produces; they never fetch or parse.

// For now a dataset is sourced either from the web (a URL) or from the local
// filesystem (files/folders). More source types may be added later.
export type DatasetSourceType = "web" | "local";

// Lifecycle of a dataset's source-preparation stage, mirroring the backend
// DatasetPreparationStatus enum.
export type PreparationStatus =
  | "not_prepared"
  | "preparing"
  | "prepared"
  | "prepared_with_errors"
  | "failed";

interface DatasetBase {
  id: string;
  name: string;
  // Preparation lifecycle. Owned by the dataset; pipelines only read it.
  preparationStatus: PreparationStatus;
  preparedAt: string | null;
  // Corpus identity: bumped on each preparation, pinned by evaluation sets to
  // detect that the text they were annotated against has changed.
  preparationGeneration: number;
  corpusFingerprint: string | null;
  createdAt?: string | null;
}

export interface WebDataset extends DatasetBase {
  sourceType: "web";
  url: string;
  // Crawl scope (follow child links / cross-domain / depth) is part of the
  // dataset's preparation config, not any pipeline.
}

export interface LocalDataset extends DatasetBase {
  sourceType: "local";
  // Selected file/folder paths.
  paths: string[];
}

export type Dataset = WebDataset | LocalDataset;

// Preparation states a pipeline may safely build an index from. Mirrors the
// backend's INDEXABLE_PREPARATION_STATUSES — launching a pipeline against
// anything else is rejected with a 409.
const INDEXABLE: ReadonlySet<PreparationStatus> = new Set<PreparationStatus>([
  "prepared",
  "prepared_with_errors",
]);

export const isIndexable = (dataset: Dataset): boolean =>
  INDEXABLE.has(dataset.preparationStatus);

// A preparation run is driven by a background worker, so the only state the UI
// can still see change on its own is "preparing" — everything else is terminal
// until the user acts. This is what gates the datasets page's polling.
export const isPreparing = (dataset: Dataset): boolean =>
  dataset.preparationStatus === "preparing";

// How often a preparing dataset's progress is re-fetched.
export const PREP_POLL_INTERVAL_MS = 5_000;

// Human-facing copy for each preparation state.
export const PREPARATION_LABELS: Record<PreparationStatus, string> = {
  not_prepared: "Not prepared",
  preparing: "Preparing…",
  prepared: "Prepared",
  prepared_with_errors: "Prepared with errors",
  failed: "Preparation failed",
};

// A single flat shape backing the form (react-hook-form is happiest with one
// flat object). It is mapped to/from the discriminated Dataset union.
export interface DatasetFormValues {
  name: string;
  sourceType: DatasetSourceType;
  // web
  url: string;
  // local
  paths: string[];
}

// ---- Preparation config ------------------------------------------------
// The per-actor settings for a dataset's preparation run, persisted on
// `datasets.prep_config` and served by GET/PUT /datasets/{id}/prep-config.
// Keys are the actors' snake_case setting keys, exactly as declared by GET
// /actor-configs, so values round-trip verbatim.
export type PrepConfig = Record<string, Record<string, unknown>>;
