# Providers

A **provider** is a saved model endpoint: where a model lives, how to reach it, and what it
is allowed to do. You configure it once on the **Providers** page and then reuse it —
pipelines embed with it, searches embed queries with it, and the reranking stage scores with
it. Nothing in Embeddorium talks to a model except through a provider.

Two independent choices define one:

| Choice | Field | Answers |
| --- | --- | --- |
| **Provider type** | `provider_type` | *How and where does the model run, and how do we reach it?* |
| **Capability** | `model_type` | *What does Embeddorium use this model for?* |

Providers are the first thing you create in a new workspace — a pipeline cannot be created
without an embedding provider. The [Quick start](getting-started.md#1-create-a-provider)
starts there for that reason.

<img src="assets/screenshots/create_provider_full.png" alt="The Providers page: the registry on the left, the provider form on the right">

## Capabilities

| Capability | What it produces | Consumed by |
| --- | --- | --- |
| `embedding` | One vector per text | The `embed_chunks` actor during indexing, and query embedding at search time |
| `cross-encoder` | A relevance score per `(query, candidate)` pair | The optional [reranking stage](retrieval.md#reranking) of a search |

These are the two capabilities that ship with handlers, so they are the two the **Capability**
dropdown offers. A capability the selected provider type has no handler for is rejected on
save — you cannot store an `ollama` cross-encoder, because Ollama serves no rerank route.

The persisted `model_type` field also accepts `text`, `long-text` and `reranker`, which no
built-in provider serves. Treat them as reserved.

## Built-in providers

| Provider type | Runtime | Capabilities | Connection fields | Capability fields (defaults) | Model scan |
| --- | --- | --- | --- | --- | --- |
| `mock` | `builtin` | `embedding`, `cross-encoder` | none | `mock_dim` (`4096`) · `seed` (blank) | — |
| `ollama` | `remote` | `embedding` | `url`, `port` (`11434`) | `model_name` (`qwen3-embedding`) | yes |
| `openai` | `remote` | `embedding` | `url` (`https://api.openai.com/v1`), `port` (unset), `api_key` | `model_name` (`text-embedding-3-small`) | — |
| `rerank_server` | `remote` | `cross-encoder` | `url`, `port` (`8012`), `api_key` | `model_name` (`BAAI/bge-reranker-v2-m3`) · `rerank_path` (`v1/rerank`) | — |

**Runtime** is a property of the plugin, not of your row: `builtin` runs in-process with no
network, `remote` talks to an HTTP endpoint. The registry filters on it. The `url` defaults
for `ollama` and `rerank_server` depend on how the backend is run — see
[Endpoints and Docker networking](#endpoints-and-docker-networking).

Everything above is only what a **new** provider's form is pre-filled with. Once saved, the
provider row is authoritative. Read the live values with
`curl -sS http://localhost:8000/providers/configs`.

### Mock

In-process: no model, no network, no download. Embedding returns random vectors of the
configured dimension; reranking returns a random permutation.

Use it to exercise a pipeline end to end before you have a model server — the ingestion run,
the collection, the search stages and the reranking badge all behave as they will with a real
model. Do not use it to judge retrieval quality: results are meaningless by design, which is
why the mock reranker shuffles rather than applying a plausible-looking heuristic you might
mistake for relevance.

- `mock_dim` is the embedding vector size, and therefore what the run's collection is sized
  for.
- `seed` is the mock reranker's only setting. Blank reshuffles on every search; set it to an
  integer and two searches become comparable.

### Ollama

A local or LAN [Ollama](https://ollama.com/download/) server over HTTP, unauthenticated,
serving embedding models. Pull a model first:

```sh
ollama pull qwen3-embedding:latest      # or nomic-embed-text, mxbai-embed-large, …
```

Set **URL** and **Port** to the server *as seen from the containers*
([Docker networking](#endpoints-and-docker-networking)), then press **Scan for models** and
pick one instead of typing a tag from memory. The scan lists only the models the server
flags as embedding models.

Ollama serves no rerank route on any path, so it offers the `embedding` capability only. For
reranking use [`rerank_server`](#rerank-server).

### OpenAI-compatible embeddings

The `openai` provider type talks to any endpoint speaking the OpenAI `/embeddings` wire
protocol — the public OpenAI API by default, or a self-hosted server that implements the same
contract. Change **URL** to point it elsewhere.

- **URL** already carries the version path (`https://api.openai.com/v1`). Leave **Port** empty
  unless your endpoint needs one.
- **API key** is stored in the provider row and rendered as a password field. There is no
  separate secret store — see [Security](architecture.md#security-and-deployment).
- There is no model scan; type the model id (`text-embedding-3-small`,
  `text-embedding-3-large`, …).

### Rerank server

A dedicated reranking endpoint. Embeddorium expects the Jina/Cohere rerank contract:

```text
POST {url}:{port}/{rerank_path}
  {"model": "...", "query": "...", "documents": ["...", "..."]}
->
  {"results": [{"index": 0, "relevance_score": 0.91}, ...]}
```

Results may come back in any order — they are mapped back onto the input positions by
`index`. A `score` field is accepted in place of `relevance_score`.

Any server implementing that contract works: llama.cpp, Infinity, TEI, vLLM, or a hosted
Jina/Cohere endpoint (which is what **API key** is for). The one field that differs between
them is `rerank_path` — llama.cpp and vLLM serve `v1/rerank`, Infinity serves `rerank`.
`model_name` is passed through; llama.cpp ignores it and serves whatever `-m` loaded, while
Infinity and vLLM validate it.

To run one on your machine, follow
[Running a reranker locally](retrieval.md#running-a-reranker-locally).

## Create a provider

Go to **Providers** and press **New provider**.

1. **Identity.** Pick a **Name** you will recognise in a pipeline dropdown six weeks from now
   — `ollama-nomic-embed` beats `provider 2`. Then pick the **Provider type** and the
   **Capability**.
2. **Connection.** The endpoint this provider talks to. Omitted for `mock`, which has nothing
   to connect to.
3. **Model configuration.** The fields for the capability you chose.
4. Press **Create provider**.

Switching **Provider type** re-seeds the whole config with the new type's defaults, since no
setting is meaningfully shared across runtimes. Switching **Capability** keeps your connection
values and re-seeds only the model fields.

There is deliberately **no "Test connection" button**: the backend exposes no endpoint that
could answer honestly, and a green light that means nothing is worse than no light. The first
real check is creating a pipeline, which probes the provider for its vector dimension and
fails with `503` if it cannot be reached.

Every field, bound and default the form renders comes from `GET /providers/configs`, which is
built from the [provider plugins](plugins.md#providers) — the page has no hardcoded list of
provider types.

Over the API (`POST`/`PUT /providers`) the connection and model settings go into one flat
`config` object whose keys are the plugin's snake_case field keys (`url`, `port`, `api_key`,
`model_name`, `mock_dim`, `rerank_path`) and are stored verbatim. The server resolves that
object against the provider type's and capability's declared fields: missing keys take plugin
defaults, undeclared keys are dropped, and a value outside its bounds is a `400` rather than a
row you discover is broken three stages later.

## Endpoints and Docker networking

The stack runs under Docker Compose, so **every URL you configure is resolved from inside a
container**. `http://localhost` there is the container's own loopback, not your machine — the
single most common reason a provider is unreachable.

| Where the model server runs | URL to configure |
| --- | --- |
| On your host (Ollama, llama.cpp, …), Docker Desktop for Mac/Windows | `http://host.docker.internal` |
| As a service you added to the Compose network | That service's name, e.g. `http://ollama` |
| A hosted API | Its public URL |

The Compose file ships no model-server service, so the second row applies only if you add
one.

New-provider forms are pre-filled from environment variables read by the `server` container.
Compose loads `.env.docker`, which already sets the container-correct values, so a fresh
Ollama or rerank-server form reads `http://host.docker.internal` out of the box. The plugin
fallbacks below apply only when the variable is unset — for example when the backend runs
directly on the host.

| Variable | Fills | Plugin fallback | `.env.docker` value |
| --- | --- | --- | --- |
| `OLLAMA_URL` | `ollama` → `url` | `http://localhost` | `http://host.docker.internal` |
| `OLLAMA_PORT` | `ollama` → `port` | `11434` | `11434` |
| `RERANKER_URL` | `rerank_server` → `url` | `http://localhost` | `http://host.docker.internal` |
| `RERANKER_PORT` | `rerank_server` → `port` | `8012` | `8012` |
| `RERANKER_PATH` | `rerank_server` → `rerank_path` | `v1/rerank` | `v1/rerank` |
| `OPENAI_BASE_URL` | `openai` → `url` | `https://api.openai.com/v1` | unset |

These are form defaults only. Changing an environment variable never rewrites a provider that
already exists. See [Configuration](reference.md#provider-form-defaults).

## Changing or deleting a provider

A pipeline run copies the **entire provider row** into its snapshot at creation time. That is
what makes results attributable, and it decides what editing a provider does:

| Consumer | Binding | Effect of editing the provider afterwards |
| --- | --- | --- |
| An existing pipeline run, and searches over its index | Snapshot taken at run creation | None. It keeps embedding and querying with what it recorded |
| A new pipeline run | Read live at creation | Uses the current values |
| The reranking stage of a search | Read live, by id, at search time | Takes effect on the next search |

Two consequences worth knowing before you edit:

- **Changing the model or its vector size gives the next pipeline its own Qdrant collection.**
  The collection name carries the provider, model and dimension, so two vector spaces can
  never land in one collection. Existing runs and their collections are untouched.
- **Deleting a provider is not blocked and breaks no existing run** — runs keep working from
  their snapshot. What breaks is anything resolving it by id: new pipelines cannot select it,
  and a saved search configuration naming it as its reranker drops back to no selection.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Pipeline creation fails with `503 Could not reach embedding provider` | The URL is not reachable from the containers, or the model server is down | Use `host.docker.internal` or the Compose service name; confirm the server answers |
| Pipeline creation fails with `400 … but an 'embedding' provider is required` | The selected provider's capability is `cross-encoder` | Select an embedding provider; a reranker is chosen on the Search page, not in the pipeline |
| **Scan for models** reports a `502` | Wrong URL or port, or Ollama is not running | Run `curl <url>:<port>/api/tags` from *inside* a container |
| Scan succeeds but the list is empty | The server runs no model that can serve this capability | `ollama pull` an embedding model, then rescan |
| Reranking changes nothing and the stage shows `Rerank (no-op)` | The rerank endpoint is unreachable or the path is wrong | Check `rerank_path` (`v1/rerank` vs `rerank`) and that the server was started in reranking mode |
| Results look random | The pipeline was indexed with the `mock` provider | Re-index with a real embedding provider; a run cannot be retro-fitted to another model |
| Embedding fails with `VectorDimensionMismatch` | A collection is being reused at a different vector size | Create the run again so it gets a collection named for its own dimension |
| The **Capability** dropdown does not offer what you expect | That provider type ships no handler for it | Use the type that does — `cross-encoder` is served by `rerank_server` and `mock` |

## Extending providers

Provider types are plugins: drop a package under `backend/plugins/provider_types/`, restart
the `server` and `worker-embed-chunks` services, and it appears in the form. There is no
registry to edit. For the adapter contract, model discovery, and a worked example, see
[Plugins → Providers](plugins.md#providers) and
[Add an embedding provider](plugins.md#add-an-embedding-provider).

## Next

- [Ingestion](ingestion.md#pipelines) — create a pipeline that embeds with this provider.
- [Retrieval](retrieval.md#reranking) — enable the reranking stage of a search.
