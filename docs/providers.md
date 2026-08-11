# Providers

A **provider** is a saved model endpoint: where a model lives, how to reach it, and what it
is allowed to do. You configure it once on the **Providers** page and then reuse it —
pipelines embed with it, searches embed queries with it, and the reranking stage scores with
it. Nothing in Embeddorium talks to a model except through a provider.

Providers are the first thing you create in a new workspace, and the
[Quick start](getting-started.md#1-create-a-provider) starts there for that reason.

<img src="assets/screenshots/create_provider_full.png" alt="The Providers page: the registry on the left, the provider form on the right">


## Create a provider

Go to **Providers**. The page is a registry on the left and a form on the right; press
**New provider** to start a blank one.

1. **Identity.** Give it a **Name** you will recognise in a pipeline dropdown six weeks from
   now — the provider type and model are shown next to it everywhere, so
   `ollama-nomic-embed` beats `provider 2`. Then pick the **Provider type** and the
   **Capability**. The panel underneath shows the selected adapter's id, its runtime badge
   (`builtin` / `remote`) and its description.
2. **Connection.** The endpoint this provider talks to. The section is omitted entirely for
   in-process providers — the mock has nothing to connect to.
3. **Model configuration.** The settings for the capability you chose. For Ollama, press
   **Scan for models** and pick one instead of typing a tag.
4. Press **Create provider**. An **Unsaved changes** marker sits next to the button whenever
   the form differs from what is saved.

Switching **Provider type** re-seeds the whole config with the new type's defaults, since no
setting is meaningfully shared across runtimes. Switching **Capability** keeps your
connection values and re-seeds only the model fields.

Saving an existing provider requires an actual edit — **Save changes** stays disabled until
the form is dirty. The collapsed **Record** section on a saved provider carries its
**Provider ID** (copyable, and what the API and MCP tools take) and its creation time.

There is deliberately **no "Test connection" button** and no health readout: the backend
exposes no endpoint that could answer honestly, and a green light that means nothing is worse
than no light. The first real check is creating a pipeline, which probes the provider for its
vector dimension and fails loudly if it cannot be reached.

### Editing and deleting

- **Editing** a provider changes what future pipelines and reranked searches use. Existing
  runs are untouched, since they carry their own snapshot.
- Changing the model (or its vector size) on a provider means the next pipeline built from it
  gets a **different collection name**, and so its own collection. That is intentional: two
  vector spaces must never land in one collection.
- **Deleting** a provider is not blocked and does not break existing runs — they keep
  embedding and searching from their snapshot. What breaks is anything that resolves it by id:
  new pipelines cannot select it, and a saved search configuration naming it as its reranker
  drops back to no selection.


## The model: a connection plus a capability

A provider is stored in PostgreSQL as one flat row:

```text
Provider { id, name, provider_type, model_type, config, created_at }
```

Two independent choices shape it:

| Layer | Field | Answers | Example |
| --- | --- | --- | --- |
| Provider type | `provider_type` | *Which runtime do we talk to, and how do we reach it?* | `ollama`, `openai`, `rerank_server`, `mock` |
| Capability | `model_type` | *What does this model do for us?* | `embedding`, `cross-encoder` |

`config` is a single flat JSON object holding both layers' settings. Its keys are the exact
snake_case field keys the plugin declares (`url`, `port`, `api_key`, `model_name`,
`mock_dim`, `rerank_path`) and they are stored and returned verbatim — never camelCased.

On create and update the server resolves that blob against the union of the provider type's
connection fields and the selected capability's fields. Missing keys are filled from the
plugin's defaults, undeclared keys are dropped, and types and bounds are checked — a port of
`70000` or a blank required URL is a `400`, not a row you discover is broken three stages
later.

The pairing is enforced too: a capability the provider type does not ship a handler for is
rejected. You cannot save an `ollama` cross-encoder, because Ollama serves no rerank route.

> Both layers come from [plugins](plugins.md#providers), so the Providers page has no
> hardcoded list of provider types. Everything the form renders — the type dropdown, the
> capability dropdown, every field, its bounds and its default — is read from
> `GET /providers/configs` at page load. Add a provider plugin and it appears here after a
> restart.

## Capabilities

| Capability | What it produces | Consumed by |
| --- | --- | --- |
| `embedding` | One vector per text | The `embed_chunks` actor during indexing, and query embedding at search time |
| `cross-encoder` | A relevance score per `(query, candidate)` pair | The optional [reranking stage](retrieval.md#reranking) of a search |

These are the two capabilities that ship with handlers, so they are the two the Capability
dropdown offers. The persisted `model_type` accepts a few other names (`text`, `long-text`,
`reranker`) that no built-in provider serves; treat them as reserved.

## Built-in provider types

| Type | Runtime | Capabilities | Connection fields (defaults) | Capability fields (defaults) | Model scan |
| --- | --- | --- | --- | --- | --- |
| `mock` | `builtin` | `embedding`, `cross-encoder` | none | `mock_dim` (`4096`) · `seed` (blank) | — |
| `ollama` | `remote` | `embedding` | `url` (`http://localhost`), `port` (`11434`) | `model_name` (`qwen3-embedding`) | yes |
| `openai` | `remote` | `embedding` | `url` (`https://api.openai.com/v1`), `port` (unset), `api_key` | `model_name` (`text-embedding-3-small`) | — |
| `rerank_server` | `remote` | `cross-encoder` | `url` (`http://localhost`), `port` (`8012`), `api_key` | `model_name` (`BAAI/bge-reranker-v2-m3`), `rerank_path` (`v1/rerank`) | — |

**Runtime** is a property of the plugin, not of your row: `builtin` runs in-process with no
network, `remote` talks to an HTTP endpoint. The registry lets you filter by it.

Every default above is only what the *form* is pre-filled with. Once saved, the provider row
is authoritative — changing an environment variable later never rewrites an existing
provider. Read the live defaults with `curl -sS http://localhost:8000/providers/configs`.

### Mock

In-process, no model, no network, no download. Embedding returns random vectors of the
configured dimension; reranking returns a random permutation.

Use it to exercise a pipeline end to end before you have a model server — the ingestion run,
the collection, the search stages, the Search Lab and the reranking badge all behave exactly
as they will with a real model. Do not use it to judge retrieval quality: results are
meaningless by design, which is precisely why the mock reranker shuffles rather than applying
some plausible-looking heuristic you might mistake for relevance.

- **Vector dimension** (`mock_dim`) defines the embedding vector size.
- **Shuffle seed** (`seed`) is the mock cross-encoder's only setting. Blank reshuffles on
  every search — good for demonstrating that the stage reorders. Set it to an integer and two
  searches become comparable.

### Ollama

A local (or LAN) Ollama server over HTTP, unauthenticated, serving `embedding` models.
To use it, first install [Ollama](https://ollama.com/download/), then pull the embedding model
you want, for example:

```sh
ollama pull qwen3-embedding:latest      # or nomic-embed-text, mxbai-embed-large, …
```

Set **URL** and **Port** to the Ollama server as seen *from the containers*, then press
**Scan for models** instead of typing a tag from memory. But remember that Embeddorium runs
under Docker Compose, which means Ollama is reached at `http://host.docker.internal`, not
`http://localhost`. That value and Ollama's usual port are already pre-filled as the defaults
for the Ollama provider type.

The only problem is that Ollama has no rerank route. Because of that, only the `embedding`
capability is available.

### OpenAI

Any remote OpenAI-compatible `/embeddings` API reached with an API key — the public OpenAI
API by default, or a self-hosted server speaking the same wire protocol (change **URL**).

- **URL** already carries the version path (`https://api.openai.com/v1`); leave **Port**
  empty unless your endpoint needs one.
- **API key** is stored in the provider row and rendered as a password field in the form.
  There is no separate secret store — see [Security](architecture.md#security-and-deployment).
- There is no model scan; type the model id (`text-embedding-3-small`,
  `text-embedding-3-large`, …).

### Rerank server

A dedicated reranking endpoint speaking the Jina/Cohere contract
(`POST <path>` with `{"model", "query", "documents"}` → `{"results": [{"index",
"relevance_score"}, …]}`). It is a provider type of its own because a provider type *is* its
connection, and a reranker's connection is not an Ollama server.

| Server | `rerank_path` | Notes |
| --- | --- | --- |
| llama.cpp | `v1/rerank` | GGUF, CPU/Metal, no Python; the local default |
| Infinity | `rerank` | Python, batching |
| TEI | `rerank` | Rust, GPU-oriented |
| vLLM | `v1/rerank` | GPU; highest throughput |
| Jina / Cohere | `v1/rerank` | Hosted; this is what **API key** is for |

`model_name` is passed through to the server. llama.cpp ignores it (it serves whatever `-m`
loaded), while Infinity and vLLM validate it. Start one locally with
[Running a reranker locally](retrieval.md#running-a-reranker-locally).

## Form defaults from the environment

There are **no** environment variables that select a provider, its model or its endpoint —
those are per-provider decisions made when you create the row. Only the values a **new**
provider's form is pre-filled with are env-sourced:

| Variable | Fallback | Fills |
| --- | --- | --- |
| `OLLAMA_URL` | `http://localhost` | `ollama` → `url` |
| `OLLAMA_PORT` | `11434` | `ollama` → `port` |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | `openai` → `url` |
| `RERANKER_URL` | `http://localhost` | `rerank_server` → `url` |
| `RERANKER_PORT` | `8012` | `rerank_server` → `port` |
| `RERANKER_PATH` | `v1/rerank` | `rerank_server` → `rerank_path` |

`.env.docker` sets the URL defaults to `http://host.docker.internal` so the form is
container-correct out of the box. See [Configuration](reference.md#provider-form-defaults).

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Pipeline creation fails with `503 Could not reach embedding provider` | The URL is not reachable from the containers, or the model server is down | Use `host.docker.internal` or the Compose service name; confirm the server answers |
| Pipeline creation fails with `400 … but an 'embedding' provider is required` | The selected provider's capability is `cross-encoder` | Select an embedding provider; a reranker is chosen on the Search page, not in the pipeline |
| **Scan for models** reports a `502` | Wrong URL/port, or Ollama is not running | Check `curl <url>:<port>/api/tags` from *inside* a container |
| Scan succeeds but the list is empty | The server is running no model that can serve this capability | `ollama pull` an embedding model, then rescan |
| Search results are unchanged with reranking on, and the stage shows `Rerank (no-op)` | The rerank endpoint is unreachable or the path is wrong | Check `rerank_path` (`v1/rerank` vs `rerank`) and that the server was started in reranking mode |
| Results look random | The pipeline was indexed with the `mock` provider | Re-index with a real embedding provider — a run cannot be retro-fitted to another model |
| Embedding fails with `VectorDimensionMismatch` | A collection is being reused at a different vector size | Create the run again so it gets a collection named for its own dimension |
| The Capability dropdown does not offer what you expect | That provider type ships no handler for it | Use the provider type that does (`cross-encoder` → `rerank_server` or `mock`) |

## Adding a provider type

A provider type is a plugin: a folder under `backend/plugins/provider_types/<name>/` with a
`base.py` adapter for the connection and one module per capability under `model_types/`.
There is no registry to edit — drop it in, restart the `server` and `worker-embed-chunks`, and
it appears in the form. See
[Plugins → Add an embedding provider](plugins.md#add-an-embedding-provider) for the contract
and a worked example.
