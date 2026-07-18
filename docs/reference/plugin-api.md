# Plugin API

The extension contracts for building plugins. For motivation see
[Plugins](../concepts/plugins.md); for the discovery mechanism see
[Plugin system](../architecture/plugin-system.md); for worked examples see the
[extension guides](../guides/extensions/create-a-plugin.md).

## Discovery

Registries walk the relevant package below `backend/plugins` with
`pkgutil.walk_packages`, skip framework and underscore-prefixed modules, import
each candidate, and collect concrete subclasses that declare a named class-level
`config`. Provider discovery also associates each `ModelTypeHandler` with the
provider package that contains it.

- No central registration is required — adding a module is enough.
- A module that fails to import logs a warning and is skipped; it does not break
  other plugins. Keep heavy/optional imports inside methods.
- Duplicate strategy names keep the first class discovered and log a warning.
- Discovery is cached per process, so restart the `server` and the relevant
  workers after any change.

## Plugin categories

| Category | Package | Base | Metadata endpoint |
| --- | --- | --- | --- |
| Source validator | `backend/plugins` (validate) | strategy base | `GET /actor-configs` |
| Source fetcher | `backend/plugins` (fetch) | strategy base | `GET /actor-configs` |
| Document filter | `backend/plugins` (filter) | strategy base | `GET /actor-configs` |
| Parser | `backend/plugins` (parse) | strategy base | `GET /actor-configs` |
| Chunker | `backend/plugins/chunkers` | `Chunker` | `GET /chunkers` |
| Embedding actor strategy | `backend/plugins` (embed) | strategy base | `GET /actor-configs` |
| Provider type | `backend/plugins/provider_types/<name>` | `ProviderTypeAdapter` | `GET /providers/configs` |
| Provider capability | `.../<name>/model_types` | `ModelTypeHandler` | `GET /providers/configs` |

## Config and field metadata

Every strategy declares a config object with a stable `name`, `label`,
`description`, and a `fields` list of `FieldSpec`. `FieldSpec` supports text,
number, checkbox, select, and provider-ID controls with defaults, bounds,
options, placeholder, and required state. The API publishes this metadata, and
the UI builds form controls from it.

- `FieldSpec.key` is stored verbatim in the run snapshot (chunker settings under
  `actor_configs.chunk_document.settings`); use snake_case and read the resolved
  value through `self._get`.
- Provider config values receive server-side type/bound validation.
- Generic actor settings are validated through Pydantic models at run creation;
  a malformed block is logged and replaced with the whole model default rather
  than rejected.

## Chunker contract

```python
class Chunker:
    config: ChunkerConfig      # name, label, description, fields
    def chunk(self, ctx: ChunkInput) -> list[Chunk]: ...
```

- Return `[]` for empty input.
- Do not persist data, publish messages, or extract links; the actor owns those.
- `ChunkInput` carries the parser's text, custom metadata, any intermediate JSON
  artifact, and the output format.

## Provider contract

A provider package has one connection adapter and one handler per capability:

```python
class ProviderTypeAdapter:
    config: ProviderTypeConfig             # name, label, description, type, fields
    def resolve_connection(self) -> ResolvedConnection: ...

class ModelTypeHandler:
    config: ModelTypeConfig                # model_type, label, fields
    def resolve(self) -> ResolvedEmbedTarget: ...
    def build_embed_client(self): ...      # keep SDK imports inside this method
```

## Reserved metadata keys and size limits

Custom metadata cannot replace the reserved keys `chunk_id`, `document_id`,
`dataset_id`, `pipeline_run_id`, or `embedding_model`. Configured JSON size
limits are enforced by rejection, not truncation (defaults; see
[Configuration](configuration.md)):

- Parser metadata: 256 KiB (`PARSER_METADATA_MAX_BYTES`)
- Parser intermediate data: 8 MiB (`PARSER_INTERMEDIATE_MAX_BYTES`)
- Chunk metadata: 256 KiB (`CHUNK_METADATA_MAX_BYTES`)
