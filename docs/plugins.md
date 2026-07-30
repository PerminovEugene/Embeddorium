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

### Custom (domain-specific) plugins

The core ships **no** domain assumptions. Anything specific to one schema, format, or domain
is a plugin, and by convention those live in a dedicated **`custom/`** folder inside their
actor's plugin package — for example `backend/plugins/chunkers/custom/` for chunkers, or
`backend/plugins/parse_source/xml_markdown/profiles/custom/` for XML rendering profiles.
Because discovery walks subpackages, a `custom/` folder needs no registration: drop a module
in, restart, and it appears. The bundled `custom/` plugins are references you can copy or
delete — see the [Estonian legal-act example](#example-processing-estonian-legal-acts-juurakt).

### Plugin categories

| Category | Package | Base class | Metadata endpoint | Built-in strategies |
| --- | --- | --- | --- | --- |
| Source validator | `backend/plugins/validate_source` | strategy base | `GET /actor-configs` | `web`, `local` |
| Source fetcher | `backend/plugins/fetch_source` | strategy base | `GET /actor-configs` | `web`, `local` |
| Document filter | `backend/plugins/filter_documents` | strategy base | `GET /actor-configs` | `keyword` |
| Parse strategy | `backend/plugins/parse_source` | strategy base | `GET /actor-configs` | `content_type` |
| Format parser | `backend/plugins/parse_source/formats` | `FormatParser` | (via parse strategy) | `html`, `xml`, `plain` |
| Chunker | `backend/plugins/chunkers` | `Chunker` | `GET /chunkers`, `GET /actor-configs` | `text_markdown` (default), `text_fixed`, `text_recursive`, `text_section`, `text_sentence`, `text_sliding_window` |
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

A structured parser may return text, custom metadata, an intermediate JSON artifact, an
output format, and explicit crawl links. Text and parser artifacts reach the chunker through
`ChunkInput`; crawl links are persisted by `parse_source` and never depend on chunking. A
chunker can restrict itself with `ChunkerConfig.accepted_input_formats`, which is validated
against the parser's output format.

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
| `openai` | `embedding` | `url` (`https://api.openai.com/v1`), `port` (unset), `api_key` | `model_name` (`text-embedding-3-small`) |
| `rerank_server` | `cross-encoder` | `url` (`http://localhost`), `port` (`8012`), `api_key` | `model_name` (`BAAI/bge-reranker-v2-m3`), `rerank_path` (`v1/rerank`) |

Only the *form defaults* are env-sourced (`OLLAMA_URL`, `OLLAMA_PORT`, `OPENAI_BASE_URL`,
`RERANKER_URL`, `RERANKER_PORT`, `RERANKER_PATH`); the saved provider record is
authoritative. Read live defaults from `GET /providers/configs`.

`cross-encoder` is served by `rerank_server`, **not** by `ollama`. Ollama exposes no rerank
route on any path, so a reranker pointed at `:11434` 404s on every search and degrades to the
un-reranked ordering. `rerank_server` points at anything speaking the Jina/Cohere rerank
contract — llama.cpp, Infinity, TEI, vLLM, Jina, Cohere. See
[Running a reranker locally](retrieval.md#running-a-reranker-locally).

### Model discovery (optional)

A provider type may declare `supports_model_discovery=True` on its `ProviderTypeConfig` and
implement `discover_models()`, which returns the models its server is running as
`DiscoveredModel(name, model_types, description)`. The flag is advertised in
`GET /providers/configs`, and the UI renders a **Scan for models** button under the model
field only where it is set; `POST /providers/discover-models` runs the scan against the
connection config *currently in the form*, so it works before the provider is saved.

Only `ollama` implements it today (`GET /api/tags` plus one `POST /api/show` per model for its
`capabilities`). `rerank_server` does not: each server in that family hosts exactly one
reranker behind an incompatible catalogue route, so there is nothing worth enumerating. Each result's `model_types` are the capabilities the server itself claims,
filtered down to the ones the provider actually serves, and distinguish two silences:

| `model_types` | Means | Effect |
| --- | --- | --- |
| `("embedding",)` | The server claims the capability | Offered for it |
| `()` | The server answered, claiming none of ours | Ruled out only for `detectable_model_types` |
| `None` | The server did not answer for this model | Ruled out for nothing |

The UI shows only the models that can serve the capability being configured, and
`detectable_model_types` is what makes that filter honest. It lists the capabilities the scan
can *positively identify*; outside that set, silence carries no information. Ollama flags
embedding models, and `embedding` is now the only capability it serves, so its
`detectable_model_types=("embedding",)` is a complete answer: an unflagged model is ruled out
for everything Ollama can be configured to do.

Network failures must be raised as `ModelDiscoveryError` (the API maps it to 502);
`ValueError` means the request itself was wrong (400).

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
    config: ClassVar[ProviderTypeConfig]        # name, label, description, type, fields,
                                                # supports_model_discovery,
                                                # detectable_model_types
    def resolve_connection(self) -> ResolvedConnection: ...   # base_url, api_key
    def discover_models(self) -> list[DiscoveredModel]: ...   # opt-in; raises otherwise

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

## Example: processing Estonian legal acts (Juurakt)

Embeddorium is domain-agnostic, so support for a specific document type is added entirely
through **custom plugins** — no core change. This worked example ingests Estonian legal acts
(the `Juurakt` XML schema, e.g. the files under `sources/`) end to end. It touches two of the
generic pipeline stages with custom plugins and leaves the rest untouched:

| Stage | Plugin | Custom? |
| --- | --- | --- |
| validate / fetch | `local` | no — generic file handling |
| filter | `keyword` | no — generic title/body match |
| **parse** | `xml` format parser + **`juurakt` render profile** | profile is custom |
| **chunk** | **`juurakt_act`** | yes |
| embed | `standard` | no |

Nothing in the core parses or chunks "legal" content; the two custom pieces below carry all of
the schema knowledge, and deleting them makes acts fall back to fully generic behavior.

### 1. Custom XML parsing — a render profile

The `xml` format parser renders *any* XML as markdown by structural shape, knowing no
vocabulary. A **render profile** teaches it one schema's conventions. The Juurakt profile lives
in the parser's `custom/` folder and only supplies what the generic algorithm cannot infer —
the act title's location (`aktinimi/nimi/pealkiri`):

```text
backend/plugins/parse_source/xml_markdown/profiles/
  README.md            # how profiles work
  custom/
    juurakt.py         # register_profile("Juurakt", RenderProfile(name="juurakt", ...))
```

Profiles are selected by the document's root **XML namespace** (`xmlns="Juurakt"`) and
auto-register on import. The result is a clean heading hierarchy: `# <act title>`,
`### peatykk — <n>` (chapters), `#### paragrahv — § <n>` (sections). See the
[profiles README](../backend/plugins/parse_source/xml_markdown/profiles/README.md).

### 2. Custom chunking — a section-aware chunker

`backend/plugins/chunkers/custom/juurakt_act.py` consumes that markdown and splits it at the
natural legal retrieval unit — one chunk per `§` section — instead of a blind character window.
Each chunk optionally carries the act title and chapter as context and is tagged
`chunk_type="act_section"` with `section` / `chapter` / `act_title` metadata:

```python
from backend.plugins.chunkers.custom.juurakt_act import JuuraktActChunker
from backend.plugins.chunkers.base import ChunkInput
from backend.plugins.parse_source.formats.xml import XmlFormatParser

markdown = XmlFormatParser().parse(open("sources/501022016017.xml").read())
chunks = JuuraktActChunker({"include_context": True}).chunk(
    ChunkInput(text=markdown, parser_output_format="markdown")
)
# -> ~25 chunks, one per §, chunk_type="act_section"
```

Because it consumes the profile's markdown rather than re-parsing XML, all `Juurakt`
vocabulary stays in the one profile module; the chunker only knows the *shape* of the markdown.

### 3. Run it

1. In the dataset's prep config, set the parse override to `xml` (or let content-type
   selection pick it) and the chunker to `juurakt_act`.
2. Point a `local` source at an act file or directory (`sources/`).
3. Restart `server`, `worker-parse-source`, and `worker-chunk-document`, then verify:

   ```sh
   curl -sS http://localhost:8000/chunkers | grep juurakt_act
   .venv/bin/python -m pytest backend/tests/plugins/chunkers/test_juurakt_act.py -q
   ```

### Adapting it to your own schema

Copy both `custom/` modules, change the namespace and heading shape, and you have a
domain-specific processing chain with no edits to any generic module. See the
[custom-plugin skill](../.claude/skills/custom-plugin/SKILL.md) for a step-by-step checklist.
