# Getting started

Install Embeddorium, run one dataset end to end, and set up a host development
environment.

## Before you start

Once you have run every installation command from the [README](../README.md#quick-start),
you should have a fully working application.

To generate real embeddings you need either a local [Ollama](https://ollama.com/download)
install or an [OpenAI](https://openai.com/) API key. You can also start with the mock
provider: its results are random, but they are enough to learn the basics of the project
before you switch to a real model.

## Quick start

Let's build our first workflow.

### 1. Create a provider

A provider is an abstraction around a model, so the same configuration can be reused across
pipelines and searches. As mentioned above, you can use a local model, a remote one
(currently only OpenAI), or the mock provider.

In the navigation, go to **Providers** and create an embedding provider — plus a cross
encoder, if you have one available.

<img src="assets/screenshots/create_provider.png" alt="Create a provider">

You can find more details on the [providers concept](concepts/providers.md) page.

### 2. Create a dataset

A dataset is a collection of documents to process for later retrieval. Embeddorium supports
web sources out of the box, as well as local files placed in the `./sources` folder. For this
example, let's index Wikipedia pages about RAG.

<img src="assets/screenshots/create_dataset.png" alt="Create a dataset from a Wikipedia source">

You can find more details on the
[datasets and sources concept](concepts/datasets-and-sources.md) page.

### 3. Prepare the dataset

Before a dataset can be indexed, it has to be prepared. In this phase each web page is
crawled and parsed, and child links are processed the same way. Switch to the **Preparation**
tab, fill out the form, and press **Prepare dataset**.

<img src="assets/screenshots/prepare_dataset.png" alt="Prepare the dataset">

### 4. Create and launch a pipeline

A pipeline is the recipe that turns a prepared dataset into vectors: which chunker splits the
canonical documents, how many chunks go into one embedding batch, and which provider
generates the embeddings. Creating one only saves a `pending` run with a full configuration
snapshot — no work starts yet.

Go to **Indexing → Pipelines**, press **New pipeline**, give it a name, select the `Wiki rag`
dataset and the embedding provider from step 1. The chunking defaults are a reasonable
starting point, so leave them as they are and press **Create pipeline**.

<img src="assets/screenshots/create_pipeline.png" alt="Create an indexing pipeline">

Then select the new pipeline in the list and press **Launch**. The run becomes `running`.
Launching is **refused with HTTP 409** unless the dataset is `prepared` or
`prepared_with_errors` — a pipeline only indexes an existing corpus, it never fetches or
parses, so step 3 has to finish first.

You can find more details on the
[ingestion pipelines concept](concepts/ingestion-pipelines.md) page.

### 5. Watch indexing

Open **Indexing Runs** and select the run. The page polls a running job every 10 seconds and
shows per-document status, errors, and chunk counts (`GET /pipeline-runs/{id}/documents`).

The run reaches `completed` when no pipeline document is still active and every scheduled
embedding batch has finished. Vectors appear in the Qdrant dashboard at
<http://localhost:6333/dashboard>; canonical artifacts appear under `tmp/datasets/`.

### 6. Run a search

**Search → Select pipeline results**, choose the completed pipeline, enter a query, select
retrieval mode **Keyword**, keep the final result limit at its default, and submit. Vector and
hybrid work mechanically with mock vectors, but their dense ranking is random.

Each query is persisted with its ordered results. Continue with
[Retrieval](retrieval.md) to configure independent candidate limits, fusion, and reranking.

### Run the API

```sh
uvicorn backend.server.main:app --reload
```

Actors are normally developed through their Compose services so each queue keeps the same
process and mount layout as the full stack.

### Run the UI

```sh
cd ui
npm ci
npm run dev
```

`VITE_SERVER_URL` overrides the API base URL; it defaults to `http://localhost:8000`.

### Stop or remove

```sh
docker compose down       # stop
docker compose down -v    # also delete PostgreSQL, Qdrant, and RabbitMQ volumes
```

If the stack does not come up, see [Troubleshooting](reference.md#troubleshooting).

## Repository structure

```text
backend/
  actors/              Dramatiq stage handlers and launchers (one package per stage)
  plugins/             Actor strategies, chunkers, provider adapters
  server/              FastAPI routers, schemas, and services
    evaluation/        Evaluation domain: annotation, matching, metrics, runner
  shared/
    clients/           HTTP, embedding, rerank, and queue clients
    models/            Pydantic domain models
    pipeline/          Run config, corpus identity, URL/hash, artifact helpers
    storage/
      sql/             SQLAlchemy models/repositories/migrations
      vector/          Qdrant wrapper and collection naming
  outbox/              SQL outbox dispatcher
  mcp/                 MCP server — the lifecycle as agent tools (see mcp-server.md)
  agent/               MCP-dependent LangGraph prototype
  tests/               Pytest suite
ui/
  src/api/             Backend HTTP clients (camelCase translation)
  src/components/      Forms, tables, controls, layout
  src/pages/           Route-level React pages
infra/
  postgres/            PostgreSQL 17 + pg_textsearch build
  qdrant/              Qdrant notes/configuration
  rabbitmq/            Broker definitions and configuration
scripts/               Local reset and worker rebuild helpers
docs/                  Public documentation
sources/               Gitignored local XML source root (SOURCE_ROOT)
tmp/datasets/          Gitignored dataset-owned raw + parsed artifacts
tmp/pipeline_run/      Gitignored per-run logs
```

`docker-compose.yml` is the runtime inventory. `pyproject.toml` is the single source of
truth for package metadata, dependency extras, and Ruff config.

## Coding conventions

### Backend boundaries

- Keep actor business logic in `handler.py`; keep Dramatiq, broker creation, logging
  context, and dependency construction in `launcher.py`.
- Preparation actors read the dataset's `prep_config`; indexing actors read the run's
  `actor_configs`. Never mix the two.
- Keep strategies close to pure transformations. Persistence and queue handoffs belong to
  actors.
- Build embedding clients through the provider registry; shared search/actor code must not
  branch on individual provider names.
- Use a `UnitOfWork` when domain writes and a downstream event must commit together. Give
  every event a stable deduplication key; indexing keys include `pipeline_id`.
- Preserve stable chunk UUIDs as Qdrant point IDs and validate vector dimensions through the
  embed client before collection creation.
- Read canonical document text only through the shared reader, so chunk offsets and
  evaluation offsets agree exactly.

### Persistence

- Add hand-written numbered SQL migrations under `backend/shared/storage/sql/migrations/`.
  There is no autogeneration.
- Migrations are rerun on every startup and must therefore be idempotent.
- Update the domain model, SQLAlchemy model, mapper, repository, store wiring, and tests
  together.
- Bind user input in SQL; never format retrieval queries into raw SQL strings.

### API and UI

- Public API models use camelCase aliases. Plugin `FieldSpec.key` values and nested raw
  configuration blobs intentionally stay snake_case.
- Keep routers thin; workflow logic belongs in service modules.
- Prefer backend-published actor/provider field metadata over duplicate frontend
  definitions.

### Style

Python 3.11+: builtin generics, `X | None`, Pydantic v2 (`model_config`, `model_validate`,
`model_dump`), SQLAlchemy 2 typed `Mapped[...]` and `select()`. Fail loud with typed
exceptions; use a module logger, never `print`. Ruff is the configured formatter and linter;
`[tool.ruff]` in `pyproject.toml` sets a 120-character line length.

## Testing

### Backend suite

```sh
.venv/bin/python -m pytest backend/tests -q
```

Focused run while iterating:

```sh
.venv/bin/python -m pytest backend/tests/server/test_search_strategy.py -v
```

The suite covers actor handlers, plugin discovery and behavior, clients, the outbox,
evaluation matching and metrics, server routes and services, and storage. Most actor tests
inject stores and clients rather than requiring RabbitMQ.

### Static checks

```sh
ruff check .
ruff format --check .
cd ui && npm run lint && npm run build
```

### Flow validation

For changes spanning actors, storage, queues, providers, retrieval, or evaluation:

1. Start the Compose stack.
2. Create a mock embedding provider.
3. Create a bounded dataset with child links disabled and prepare it.
4. Confirm the dataset reaches `prepared`.
5. Create and launch a pipeline; confirm it completes and chunk statuses become `embedded`.
6. Run keyword search and, where relevant, semantic/hybrid search.
7. Inspect per-source errors and the raw/parsed artifacts.

The mock provider avoids a model dependency but cannot validate semantic relevance. Use a
real provider for relevance-sensitive changes.

The repository has no configured CI workflow; run these checks locally before opening a pull
request.
