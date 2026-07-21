// An ingestion pipeline builds a vector index from an already-prepared Dataset
// corpus. It configures the indexing actors only — chunking, embedding and
// vector storage. Fetching and parsing the sources is Dataset preparation and
// is configured on the datasets page (see components/datasets/prepActors.ts).
//
// The embedding provider is selected inside the embed_chunks actor config
// (actorSettings["embed_chunks"]["provider"]) rather than at the root level —
// see actors.ts for the "provider" field type. A pipeline is backed by a
// `/pipeline-runs` row (see api/ingestionPipelines.ts).

// The settings vocabulary is shared with the dataset preparation form so both
// render backend-declared plugin fields identically; re-exported here so
// existing imports from this module keep working.
export type {
  ActorConfig,
  ActorConfigMap,
  ActorDef,
  ActorSettings,
  PluginFieldDef,
  SettingField,
  SettingValue,
  StrategyConfig,
} from "../actor-settings/types";

import type { ActorSettings } from "../actor-settings/types";

// Lifecycle state of a pipeline run, mirroring the backend status enum.
export type PipelineStatus = "pending" | "running" | "completed" | "failed";

export interface IngestionPipeline {
  id: string;
  name: string;
  // Datasets indexed by the pipeline.
  datasetIds: string[];
  // Per-actor indexing configuration. embed_chunks.provider holds the chosen
  // embedding provider id.
  actorSettings: ActorSettings;
  // Lifecycle status; "pending" until launched.
  status: PipelineStatus;
  // Display-only fields pulled from the backend run snapshot.
  collection?: string;
  embedModel?: string;
  createdAt?: string | null;
}

// A single flat shape backing the form. Mirrors IngestionPipeline without its
// server-assigned id.
export interface IngestionPipelineFormValues {
  name: string;
  datasetIds: string[];
  actorSettings: ActorSettings;
}
