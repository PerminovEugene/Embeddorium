# Plugins

Plugins isolate the behavior that varies between pipelines from the actor and
orchestration plumbing that stays the same. A **plugin** is a strategy class
that Embeddorium discovers and loads at import time — parsers, chunkers,
filters, source validators/fetchers, embedding adapters, and rerank handlers are
all plugins.

This page explains the model. For the extension contracts and field metadata,
see [Plugin API](../reference/plugin-api.md); to build one, see the
[extension guides](../guides/extensions/create-a-plugin.md).

## Plugin-backed actors

Registries discover concrete subclasses under `backend/plugins` with
`pkgutil.walk_packages`, import them, and cache the resulting name-to-class map
for the process lifetime.

| Actor | Built-in strategies |
| --- | --- |
| `validate_source` | `web`, `local` |
| `fetch_source` | `web`, `local` |
| `filter_documents` | `keyword` |
| `parse_source` | `content_type` plus format parsers `html`, `xml`, `plain` |
| `chunk_document` | `legal_xml`, `text_fixed`, `text_markdown`, `text_recursive`, `text_section`, `text_sentence`, `text_sliding_window` |
| `embed_chunks` | `standard` |

Provider types use the same discovery under
`backend/plugins/provider_types`, with one connection adapter and one or more
model-type capability handlers.

## Why the split

Actor handlers own database state, file I/O, outbox messages, and status
changes. Strategies own only the varying transformation. This keeps most
strategies directly unit-testable without RabbitMQ or PostgreSQL.

## Metadata contract

Each strategy declares a stable name, label, description, and a `FieldSpec`
list. The API publishes this metadata through `GET /actor-configs` and
`GET /providers/configs`, and the UI builds configuration controls from it.

Structured parsers may return text, custom metadata, an intermediate JSON
artifact, and an output format; chunkers receive that in `ChunkInput`. Custom
metadata cannot replace the reserved keys `chunk_id`, `document_id`,
`dataset_id`, `pipeline_run_id`, or `embedding_model`. Configured JSON size
limits are enforced by rejection, not truncation (see
[Configuration](../reference/configuration.md)).

Discovery is cached per process, so adding or changing a plugin requires
restarting the server and the relevant workers. The frontend currently exposes a
selectable strategy for chunkers; for other actors it chooses the built-in
strategy by dataset type or a fixed mapping, so extending those selectors needs
a frontend change.
