# Repository structure

```text
backend/
  actors/              Dramatiq stage handlers and launchers
  plugins/             Actor strategies, chunkers, provider adapters
  server/              FastAPI routers, schemas, and services
  shared/
    clients/           HTTP, embedding, rerank, and queue clients
    models/            Pydantic domain models
    pipeline/          Run config, URL, hashing, and artifact helpers
    storage/
      sql/             SQLAlchemy models/repositories/migrations
      vector/          Qdrant wrapper and collection naming
  outbox/              SQL outbox dispatcher
  mcp/                 Incomplete MCP prototype
  agent/               Incomplete MCP-dependent LangGraph prototype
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
sources/               Gitignored local XML source root
tmp/pipeline_run/      Gitignored run logs and source artifacts
```

`docker-compose.yml` is the runtime inventory. `pyproject.toml` is the single
source of truth for package metadata, dependency extras, and Ruff config.

## Frontend notes

API modules under `ui/src/api` translate camelCase HTTP objects into UI types;
nested run snapshots remain snake_case because the backend returns raw JSON model
dumps in those blocks. Dataset and provider forms become read-only after
creation and offer delete rather than edit, despite the backend exposing PUT
endpoints. Pipeline creation can select multiple datasets; the client sends one
create request per dataset with the same actor settings. The Search form stores
inputs and preferences in `localStorage` (not result arrays), and Indexing Runs
polls running selections every 10 seconds. Route-to-concept mapping is in
[System architecture](../architecture/system-architecture.md#frontend-boundary).
