# Getting started

Install Embeddorium, run one dataset end to end, and set up a host development
environment.

## Prerequisites

- Git
- Docker Engine or Docker Desktop with Compose v2 (`docker compose`)
- Free host ports `5173`, `8000`, `6333`, `6334`, `5432`, `5672`, `15672`
  (`5173` and `8000` are overridable via `UI_PORT` / `SERVER_PORT` in `.env`)

Python and Node are not needed for the Compose path — every service runs in a container.

## Install

### Clone and configure

```sh
git clone https://github.com/PerminovEugene/Embeddorium.git embeddorium
cd embeddorium
cat > .env <<'EOF'
POSTGRES_USER=embeddorium_user
POSTGRES_PASSWORD=embeddorium_pass
POSTGRES_DB=embeddorium_db
POSTGRES_PORT=5432
RABBITMQ_USER=embeddorium_user2
RABBITMQ_PASSWORD=embeddorium_pass2
RABBITMQ_PORT=5672
RABBITMQ_MANAGEMENT_PORT=15672
RABBITMQ_VHOST=/
SERVER_PORT=8000
UI_PORT=5173
EOF
```

Compose reads `.env` only for `${...}` interpolation — the variables above are the complete
set it interpolates. Containers load `.env.docker`, whose hosts are Compose service names
(`postgres`, `rabbitmq`, `qdrant`). **Do not copy `.env.docker` over `.env`**: those
hostnames do not resolve outside the stack. See
[Environment variables](reference.md#environment-variables) for the full list.

### Start the stack

```sh
docker compose up -d --build
scripts/migrate.sh          # first run, and after pulling a new migration
docker compose ps
```

Migrations are an explicit step, not part of `docker compose up` — that keeps everyday
restarts fast. Run `scripts/migrate.sh` (equivalently `docker compose run --rm migrate`)
once during setup, and again whenever a change adds a file under
`backend/shared/storage/sql/migrations/`. Open <http://localhost:5173> once `server` and
`ui` are up.

### Stop or remove

```sh
docker compose down       # stop
docker compose down -v    # also delete PostgreSQL, Qdrant, and RabbitMQ volumes
```

If the stack does not come up, see [Troubleshooting](reference.md#troubleshooting).

## Quick start

One complete flow: provider, dataset, preparation, pipeline, search. It uses the **mock**
embedding provider, so no model server is required. Mock vectors are random — the goal is
to validate the flow, not to judge relevance. Use keyword (BM25) search for meaningful
results with a mock provider.

Steps use the UI; every action has a REST equivalent in the [API reference](reference.md#http-api).

### 1. Create a provider

**LLM Providers → Create new**:

- Provider type: **Mock**
- Model type: **Embedding**
- Name: `mock-embed`
- `mock_dim`: keep the default (`4096`)

### 2. Create a dataset

**Datasets → Create new**, choose **Web**, and enter one reachable seed URL. A dataset owns
where content comes from and how it becomes canonical parsed documents — never chunking or
embedding. See [Datasets and sources](ingestion.md#datasets-and-sources).

For a bounded first run, open the dataset's preparation config and turn **follow child
links** off.

### 3. Prepare the dataset

Click **Prepare dataset**. Preparation fetches, filters, and parses every source into
canonical documents. It creates **no** chunks, embeddings, or Qdrant collection.

Watch the status badge move `not_prepared → preparing → prepared`. Per-source progress is
on the same page (`GET /datasets/{id}/targets`). A dataset that finishes with some permanent
failures becomes `prepared_with_errors` and is still indexable.

### 4. Create and launch a pipeline

**Pipelines → Create new**, select the prepared dataset and the `mock-embed` provider, and
create it. This saves a `pending` run with a full configuration snapshot; it does not start
work.

Select the new pipeline and launch it. The run becomes `running`. Launching is **refused
with HTTP 409** unless the dataset is `prepared` or `prepared_with_errors`.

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

## Local development setup

For a container-only runtime, use [Install](#install) above.

### Python

Python 3.11 or newer.

```sh
python3.11 -m venv .venv
source .venv/bin/activate
pip install -e '.[dev,server,web,embed]'
```

Optional extras exist for `mcp` (see [MCP server](mcp-server.md)) and `agent` (a
prototype).

Write a `.env` in the repository root with at least the five required variables
(`POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `RABBITMQ_USER`,
`RABBITMQ_PASSWORD`). Every host defaults to `localhost`, so that is enough for a host run.

### Infrastructure

The backend requires the Postgres and RabbitMQ variables at import time.

```sh
docker compose up -d --build postgres rabbitmq qdrant
python -m backend.shared.storage.sql.migrate
```

The custom Postgres image is required for BM25: it builds and preloads `pg_textsearch`.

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
