# System architecture

Embeddorium separates orchestration state, source artifacts, dense vectors, and
message transport, and runs them as a set of Docker Compose services on one
trusted host.

## System context

```mermaid
flowchart LR
    User["Local user"] --> UI["React UI"]
    User --> API["FastAPI / REST"]
    UI --> API
    API --> PG["PostgreSQL"]
    API --> QD["Qdrant"]
    API --> RMQ["RabbitMQ"]
    API --> Model["Embedding / rerank HTTP service"]
    RMQ --> Workers["Dramatiq ingestion workers"]
    Workers --> PG
    Workers --> QD
    Workers --> Files["Run artifacts on filesystem"]
    Workers --> Model
    Dispatcher["Outbox dispatcher"] --> PG
    Dispatcher --> RMQ
```

## Responsibilities

- **PostgreSQL** is the system of record for datasets, providers, runs, targets,
  documents, chunks, links, outbox events, and search history.
- **Filesystem** holds raw and parsed source text below a run directory.
- **Qdrant** stores one vector point per chunk.
- **RabbitMQ** carries Dramatiq actor messages.
- **FastAPI** exposes management, retrieval, comparison, and plugin-metadata
  APIs, and runs retrieval synchronously.
- **React/Vite UI** calls those APIs.

Ingestion is a set of single-purpose actors. Each actor has a handler containing
the stage logic and a launcher containing Dramatiq, broker, logging, and process
wiring. Downstream stage messages are normally committed to an outbox with the
data they depend on and published by a standalone dispatcher. Actors read the
run's dataset/provider/actor snapshot rather than consulting mutable UI state.

## Runtime topology

Compose starts infrastructure, one API, one UI, one migration job, one outbox
loop, and one worker container per actor.

| Service | Responsibility | Host exposure |
| --- | --- | --- |
| `postgres` | PostgreSQL 17 plus `pg_textsearch` | `${POSTGRES_PORT:-5432}` |
| `qdrant` | Dense-vector storage | `6333`, `6334` |
| `rabbitmq` | Dramatiq broker and management UI | `${RABBITMQ_PORT:-5672}`, `${RABBITMQ_MANAGEMENT_PORT:-15672}` |
| `migrate` | Reapply ordered SQL migrations, then exit | none |
| `server` | FastAPI and synchronous retrieval | `${SERVER_PORT:-8000}` |
| `ui` | Vite development server | `${UI_PORT:-5173}` |
| `worker-outbox-dispatcher` | Publish committed outbox events | none |
| `worker-*` | One ingestion stage each | none |
| `mcp` | Incomplete MCP server (experimental) | `8080` |

The `mcp` service runs `backend/mcp/server.py`, which is incomplete; it is not a
supported runtime path. See
[Scope and limitations](../product/scope-and-limitations.md).

## Concurrency and startup

Every Dramatiq service is launched with `--processes 1 --threads 1` and consumes
one queue, so the shipped concurrency per stage — including embedding — is one
message at a time. There is no application rate limiter; raising processes,
threads, or replicas increases concurrent provider calls, and the embed client
cache relies on a single thread to avoid first-initialization races.

The outbox dispatcher is a single poll loop that reads up to 100 pending events
and sleeps one second only when it publishes none.

Workers wait for RabbitMQ health and successful migration completion. Most
database dependencies use `service_started` rather than a Postgres health check;
the migration entry point retries the database up to 60 times at one-second
intervals. The `server` and `qdrant` services have no Compose health check.

## Frontend boundary

The UI is a React 19 single-page application (TypeScript, Vite 6) that calls the
server at `VITE_SERVER_URL` (default `http://localhost:8000`). Its routes map to
the product concepts:

| Path | Header label | Purpose |
| --- | --- | --- |
| `/` | Search | Manual embedding comparison or run-scoped retrieval |
| `/search-comparison` | Search Lab | Compare persisted search results |
| `/datasets` | Datasets | Create/view/delete source definitions |
| `/providers` | LLM Providers | Create/view/delete provider configs |
| `/ingestion-pipelines` | Pipelines | Create, inspect, launch, relaunch, delete runs |
| `/pipeline-runs` | Indexing Runs | Poll and inspect run/target progress |

Actor and provider controls are partially metadata-driven from
`GET /actor-configs` and `GET /providers/configs`; schedule-embedding,
link-scheduling, and vector-similarity controls remain hardcoded in the
frontend. See [Repository structure](../development/repository-structure.md).
