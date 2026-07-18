# Domain model and persistence

This page describes each major entity together with where it is stored and how
it is deleted. The UI and backend do not always use the same name: the Pipelines
page manages `pipeline_runs`, and there is no separate persisted "pipeline
template" entity.

## Entities

| Product object | Table | Purpose |
| --- | --- | --- |
| Dataset | `datasets` | Named web seed or local paths |
| Provider | `providers` | Model runtime, capability, and validated config |
| Pipeline run | `pipeline_runs` | Dataset and actor-config snapshot plus lifecycle |
| Source work item | `crawl_targets` | Per-run URL/file status and lineage |
| Fetch | `source_fetches` | Retrieval provenance and raw artifact path |
| Document | `documents` | Parsed provenance, structured output, text path |
| Chunk | `document_chunks` | Searchable text, metadata, offsets, embed status |
| Discovered link | `discovered_links` | Link lineage and scheduling state |
| Search input | `search_inputs` | Persisted query text |
| Search | `searches` | Run-scoped strategy config and ordered result JSON |
| Outbox event | `outbox_events` | Durable downstream message and publish state |

```mermaid
erDiagram
    PIPELINE_RUN ||--o{ CRAWL_TARGET : scopes
    CRAWL_TARGET ||--o| SOURCE_FETCH : produces
    CRAWL_TARGET o|--o| DOCUMENT : points_to
    DOCUMENT ||--o{ DOCUMENT_CHUNK : contains
    DOCUMENT ||--o{ DISCOVERED_LINK : discovers
    PIPELINE_RUN ||--o{ SEARCH : scopes
    SEARCH_INPUT ||--o{ SEARCH : supplies
```

Datasets and providers are intentionally absent from the relationship diagram:
pipeline runs store JSON snapshots rather than foreign keys to those mutable
records.

## Snapshots and lifecycle

Creating a pipeline run copies the dataset and the selected embedding provider
into JSON snapshots and resolves actor defaults. A run is created `pending`,
launched to `running`, and completed by the status tracker when no active crawl
target or embedding batch remains. An operator can also set `failed`; completed
and failed runs can be relaunched.

Because a run holds snapshots, updating or deleting the original dataset/provider
does not rewrite it. This is what keeps runs reproducible and comparable.

A search selects a pipeline run rather than a raw Qdrant collection, which gives
the server the exact provider snapshot and collection recorded by ingestion, and
the run ID used to scope both dense and BM25 results.

## PostgreSQL

Migrations are ordered SQL files. The runner executes every file on every
invocation, so migrations are expected to be idempotent. The Compose Postgres
image is based on version 17 and builds `pg_textsearch` (tag `v1.3.1`) for the
BM25 index.

## Filesystem

Raw and parsed content is stored relative to `PIPELINE_RUNS_DIR` (default
`/tmp/pipeline_runs` inside services, bind-mounted to `tmp/pipeline_run` on the
host):

```text
<run-id>[__<run-name>]/
  logs/
  sources/<crawl-target-id>/
    raw/content.<ext>
    parsed/content.txt
```

The database stores relative paths so every container sharing the mount resolves
the same artifact.

## Qdrant

Collections are named `BASE_<dataset-name>_qwen_embed_8b`. A point ID is the
chunk UUID; payload fields include chunk/document IDs, chunk index/type, pipeline
run ID, and namespaced system/custom metadata. Re-upserting a chunk overwrites
the same point. Collections are created only when absent, and their vector size
and distance cannot be changed by a later run that reuses the same name.

## Delete and retention behavior

- Deleting a pipeline run cascades its crawl targets, their source fetches, and
  searches in SQL, and removes run directories whose name begins with the run
  UUID.
- `documents.crawl_target_id` is not a foreign key, so documents and their
  chunks are not automatically removed by run deletion.
- The run's Qdrant points and `search_inputs` rows are not removed either; normal
  searches simply cannot select a deleted run.
- Deleting a dataset or provider does not remove run snapshots.
- Automatic retention, archival, and per-run Qdrant cleanup are not implemented.
  `scripts/full-clean.sh` purges queues, deletes all Qdrant collections, resets
  the schema, clears logs, and rebuilds workers.
