# Plugins

Plugins isolate the behavior that varies between pipelines from the actor and orchestration
plumbing that stays the same. A **plugin** is a strategy class that Embeddorium discovers and
loads at import time — parsers, chunkers, filters, source validators and fetchers, embedding
adapters, and rerank handlers are all plugins.

There is no marketplace, no sandbox, and no central registry to edit: you add a module,
restart the processes that consume it, and it appears in the API metadata.

## The model

### Responsibility split

Actor handlers own database state, file I/O, outbox messages, status changes, and shared
validation. Strategies own only the varying transformation:

- source identity and admissibility;
- fetching source bytes or text;
- relevance decisions;
- parsing by format;
- chunk construction;
- provider and model target resolution.

This is what keeps most strategies directly unit-testable without RabbitMQ or PostgreSQL.
Strategies must not persist data, publish messages, extract links, or change status.

### Discovery

Actor registries walk the corresponding package below `backend/plugins` with
`pkgutil.walk_packages`, skip framework and underscore-prefixed modules, import each
candidate, and collect concrete subclasses that declare a named class-level `config`. Provider
discovery also associates each `ModelTypeHandler` with the provider package containing it.

- A module that fails to import logs a warning and is skipped; it does not break other
  plugins. Keep heavy or optional imports inside methods, not at module top level.
- Duplicate strategy names keep the first class discovered and log a warning.
- Registries cache results for the process lifetime, so a changed plugin requires restarting
  the `server` and the relevant workers.

### Plugin categories

| Category | Package | Base class | Metadata endpoint | Built-in strategies |
| --- | --- | --- | --- | --- |
| Source validator | `backend/plugins/validate_source` | strategy base | `GET /actor-configs` | `web`, `local` |
| Source fetcher | `backend/plugins/fetch_source` | strategy base | `GET /actor-configs` | `web`, `local` |
| Document filter | `backend/plugins/filter_documents` | strategy base | `GET /actor-configs` | `keyword` |
| Parse strategy | `backend/plugins/parse_source` | strategy base | `GET /actor-configs` | `content_type` |
| Format parser | `backend/plugins/parse_source/formats` | `FormatParser` | (via parse strategy) | `html`, `xml`, `plain` |
| Chunker | `backend/plugins/chunkers` | `Chunker` | `GET /chunkers`, `GET /actor-configs` | `text_markdown` (default), `text_fixed`, `text_recursive`, `text_section`, `text_sentence`, `text_sliding_window`, `legal_xml` |
| Embed actor strategy | `backend/plugins/embed_chunks` | strategy base | `GET /actor-configs` | `standard` |
| Provider type | `backend/plugins/provider_types/<name>` | `ProviderTypeAdapter` | `GET /providers/configs` | `mock`, `ollama`, `openai` |
| Provider capability | `.../<name>/model_types` | `ModelTypeHandler` | `GET /providers/configs` | `embedding`, `cross-encoder` |

### Frontend coverage

The frontend exposes a selectable strategy for **chunkers**. For the other actors it chooses
the built-in strategy by dataset type or a fixed mapping, even when discovery returns more, so
extending those selectors requires a frontend change. The backend will still discover and
serve the new strategy through `GET /actor-configs`.

## Configuration metadata

Every strategy declares a config object with a stable `name`, `label`, `description`, and a
`fields` list of `FieldSpec` (`backend/plugins/_fields.py`):

```python
@dataclass
class FieldSpec:
    key: str                 # exact snake_case storage key, never camelCased
    label: str
    type: str                # "text" | "number" | "checkbox" | "select" | "provider_id"
    default: Any
    min: int | None = None
    max: int | None = None
    options: list[dict] | None = None   # [{"value": ..., "label": ...}] for "select"
    placeholder: str | None = None
    required: bool = False
```

The API publishes this metadata and the UI builds form controls from it.

- `FieldSpec.key` is stored verbatim in the run snapshot (chunker settings under
  `actor_configs.chunk_document.settings`). Use snake_case and read the resolved value through
  `self._get`.
- Provider config values get server-side type and bound validation.
- Generic actor settings are validated through Pydantic models at pipeline creation; a
  malformed block is logged and replaced with the **whole model's** defaults rather than
  rejecting the request.

### Reserved metadata keys and size limits

Custom metadata cannot replace the reserved keys `chunk_id`, `document_id`, `dataset_id`,
`pipeline_run_id`, or `embedding_model`. JSON size limits are enforced by **rejection, not
truncation**:

| Limit | Default | Variable |
| --- | --- | --- |
| Parser metadata | 256 KiB | `PARSER_METADATA_MAX_BYTES` |
| Parser intermediate data | 8 MiB | `PARSER_INTERMEDIATE_MAX_BYTES` |
| Chunk metadata | 256 KiB | `CHUNK_METADATA_MAX_BYTES` |

## The workflow

1. **Add a module** under the right package with a class that sets a named config and
   implements the required interface.
2. **Restart discovery consumers** — the `server` and the relevant worker (for example
   `worker-chunk-document` for a chunker).
3. **Verify metadata:**

   ```sh
   curl -sS http://localhost:8000/chunkers
   curl -sS http://localhost:8000/actor-configs
   curl -sS http://localhost:8000/providers/configs
   ```

4. **Add a focused test.** Most strategies are pure enough to test without RabbitMQ or
   PostgreSQL.

## Chunkers

### Contract

```python
class Chunker(ABC):
    config: ClassVar[ChunkerConfig]     # name, label, description, restrictions,
                                        # fields, accepted_input_formats
    def chunk(self, ctx: ChunkInput) -> list[Chunk]: ...
```

`ChunkInput` carries the normalized parsed `text`, the original `raw_content` (for
structure-aware chunkers, `None` when unavailable — fall back to `text` rather than erroring),
`source_url`, `language`, `content_type`, `document_id`, `document_metadata`,
`parser_intermediate`, and `parser_output_format`.

`Chunk` carries `text`, a `chunk_type` (default `"passage"`), `metadata`, and optional
`start_offset` / `end_offset` — character offsets into `ChunkInput.text`, start inclusive, end
exclusive. Chunkers whose output is not a contiguous slice of the input leave them `None`
rather than inventing offsets.

> Offsets matter beyond chunking: retrieval evaluation matches retrieved chunks to ground-truth
> passages by canonical offset overlap. A chunker that reports offsets participates in
> [evaluation](retrieval.md#retrieval-evaluation) precisely; one that returns `None` does not.

Rules:

- Return `[]` for empty input.
- Do not persist data, publish messages, or extract links — the actor owns those.
- Custom metadata cannot use the reserved keys listed above.

### Add a chunker

Create `backend/plugins/chunkers/double_newline.py`:

```python
from backend.plugins._fields import FieldSpec
from backend.plugins.chunkers.base import Chunk, Chunker, ChunkerConfig, ChunkInput


class DoubleNewlineChunker(Chunker):
    config = ChunkerConfig(
        name="double_newline",
        label="Double newline",
        description="Splits text at blank lines.",
        fields=[
            FieldSpec(key="min_chars", label="Minimum characters", type="number", default=200, min=1)
        ],
    )

    def chunk(self, ctx: ChunkInput) -> list[Chunk]:
        if not ctx.text.strip():
            return []
        minimum = int(self._get("min_chars"))
        output: list[Chunk] = []
        buffer = ""
        for paragraph in ctx.text.split("\n\n"):
            buffer = f"{buffer}\n\n{paragraph}" if buffer else paragraph
            if len(buffer) >= minimum:
                output.append(Chunk(text=buffer))
                buffer = ""
        if buffer:
            output.append(Chunk(text=buffer))
        return output
```

Restart `server` and `worker-chunk-document`, then:

```sh
curl -sS http://localhost:8000/chunkers
.venv/bin/python -m pytest backend/tests/plugins/chunkers -q
```

Add a test that instantiates the class and calls `chunk(ChunkInput(...))`. No database or
broker is required.

## Parsers

Format parsers live under `backend/plugins/parse_source/formats` and declare a
`FormatParserConfig` with a `name` and the normalized `content_types` they handle. The
`content_type` parse strategy selects among them, either by the dataset's
`prep_config.parse_source.parser` override or by the fetched content type; no match sets the
crawl target to `skipped_unsupported`.

A structured parser may return text, custom metadata, an intermediate JSON artifact, and an
output format, all of which reach the chunker through `ChunkInput`. A chunker can restrict
itself with `ChunkerConfig.accepted_input_formats`, which is validated against the parser's
output format.

Because the frontend selects a parser by content type, a new parser is discovered by the
backend but selecting it from the UI requires a frontend change.

## Providers

A **provider** is a saved model endpoint and capability, stored in PostgreSQL:

```text
Provider { id, name, provider_type, model_type, config, created_at }
```

`provider_type` names a discovered runtime adapter; `model_type` names the capability. The
flat `config` JSON object is validated against the adapter's connection fields plus the
selected capability handler's fields.

### Built-in provider types

| Type | Capability | Connection fields | Model fields (defaults) |
| --- | --- | --- | --- |
| `mock` | `embedding` | none (builtin) | `mock_dim` (`4096`) |
| `ollama` | `embedding` | `url` (`http://localhost`), `port` (`11434`) | `model_name` (`qwen3-embedding`) |
| `ollama` | `cross-encoder` | `url`, `port` | `model_name` (`qllama/bge-reranker-v2-m3:latest`), `rerank_path` (`v1/rerank`) |
| `openai` | `embedding` | `url` (`https://api.openai.com/v1`), `port` (unset), `api_key` | `model_name` (`text-embedding-3-small`) |

Only the *form defaults* are env-sourced (`OLLAMA_URL`, `OLLAMA_PORT`, `OPENAI_BASE_URL`,
`RERANKER_PATH`); the saved provider record is authoritative. Read live defaults from
`GET /providers/configs`.

The `cross-encoder` capability is registered under `ollama`, but its URL may point at vLLM,
Infinity, TEI, or any compatible rerank server.

### Snapshots

A pipeline requires a provider whose `model_type` is `embedding` (HTTP 400 otherwise). The
entire provider record is copied into `actor_configs.embed_chunks.provider`. Both ingestion and
semantic query embedding resolve their client from that snapshot, so a search uses exactly the
model the pipeline indexed with.

Reranking is different: it takes the ID of a current `cross-encoder` provider at search time
and is never part of a pipeline snapshot.

### Networking

Provider URLs must be reachable from the process making the request. The embedding worker and
API server run in containers under Compose, so a model on a Docker Desktop host is normally
reached at `http://host.docker.internal`, not `localhost`.

### Contract

```python
class ProviderTypeAdapter(ABC):
    config: ClassVar[ProviderTypeConfig]        # name, label, description, type, fields
    def resolve_connection(self) -> ResolvedConnection: ...   # base_url, api_key

class ModelTypeHandler(ABC):
    config: ClassVar[ModelTypeConfig]           # model_type, label, fields
    def resolve(self) -> ResolvedEmbedTarget: ...        # embedding handlers
    def build_embed_client(self) -> EmbedClient: ...     # embedding handlers
    def resolve_rerank(self) -> ResolvedRerankTarget: ...# reranker handlers
    def build_rerank_client(self) -> RerankClient: ...   # reranker handlers
```

The base implementations raise, so a handler that implements the wrong half fails loudly.

### Add an embedding provider

Discovery associates handlers with the provider package containing them, so no central
registration edit is required.

```text
backend/plugins/provider_types/acme/
  __init__.py
  base.py
  model_types/
    __init__.py
    embedding.py
```

Connection adapter:

```python
# backend/plugins/provider_types/acme/base.py
from backend.plugins.provider_types._remote import api_key_field, build_base_url, url_field
from backend.plugins.provider_types.base import (
    ProviderTypeAdapter,
    ProviderTypeConfig,
    ResolvedConnection,
)


class AcmeProviderType(ProviderTypeAdapter):
    config = ProviderTypeConfig(
        name="acme",
        label="Acme",
        description="An OpenAI-compatible embedding endpoint.",
        type="remote",
        fields=[url_field("https://api.example.invalid/v1"), api_key_field()],
    )

    def resolve_connection(self) -> ResolvedConnection:
        return ResolvedConnection(
            base_url=build_base_url(self._get("url"), None),
            api_key=self._get("api_key") or None,
        )
```

Embedding capability:

```python
# backend/plugins/provider_types/acme/model_types/embedding.py
from backend.plugins.provider_types._remote import model_name_field
from backend.plugins.provider_types.base import (
    ModelTypeConfig,
    ModelTypeHandler,
    ResolvedEmbedTarget,
)


class AcmeEmbedding(ModelTypeHandler):
    config = ModelTypeConfig(
        model_type="embedding",
        label="Embedding",
        fields=[model_name_field("acme-embed")],
    )

    def resolve(self) -> ResolvedEmbedTarget:
        return ResolvedEmbedTarget(
            provider="openai",
            model=self._get("model_name"),
            base_url=self.connection.base_url,
            api_key=self.connection.api_key,
        )

    def build_embed_client(self):
        from backend.plugins.provider_types.openai._embed_client import OpenAIEmbedClient

        target = self.resolve()
        if not target.base_url or not target.model:
            raise ValueError("acme embedding provider requires URL and model")
        return OpenAIEmbedClient(
            model=target.model,
            base_url=target.base_url,
            api_key=target.api_key,
        )
```

Concrete clients live with the provider that builds them, in an underscore-prefixed module
inside the provider package (`ollama/_embed_client.py`, `openai/_embed_client.py`,
`mock/_embed_client.py`). The underscore keeps discovery from importing them, and
`backend/shared/` keeps only the `EmbedClient` / `RerankClient` protocols the clients satisfy —
shared code never imports a plugin. A client whose wire protocol is not vendor-specific may be
reused across providers: the example above reuses the OpenAI-compatible client, and every
`cross-encoder` handler reuses `provider_types/_http_rerank_client.py`.

Keep SDK or client imports inside `build_embed_client` so discovery stays cheap and one
missing optional dependency does not break unrelated providers.

Restart `server` and `worker-embed-chunks`, then:

```sh
curl -sS http://localhost:8000/providers/configs
.venv/bin/python -m pytest backend/tests/plugins/provider_types -q
```
