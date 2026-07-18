# Configuration

Embeddorium is configured through environment variables. The backend loads
`.env` on the host; Compose services load `.env.docker`; and Compose itself reads
`.env` for `${...}` interpolation. Do not copy `.env.docker` into `.env` — its
hosts are Compose service names that do not resolve outside the stack.

## Environment variables

| Variable | Required/default | Purpose |
| --- | --- | --- |
| `POSTGRES_USER` | required | Database user |
| `POSTGRES_PASSWORD` | required | Database password |
| `POSTGRES_DB` | required | Database name |
| `POSTGRES_HOST` | `localhost` | Database host |
| `POSTGRES_PORT` | `5432` | Database port |
| `QDRANT_URL` | `http://localhost:6333` | Vector API |
| `RABBITMQ_USER` | required | Broker user |
| `RABBITMQ_PASSWORD` | required | Broker password |
| `RABBITMQ_HOST` | `localhost` | Broker host |
| `RABBITMQ_PORT` | `5672` | AMQP port |
| `RABBITMQ_MANAGEMENT_PORT` | `15672` | RabbitMQ management UI port |
| `RABBITMQ_VHOST` | `/` | Broker virtual host |
| `SERVER_PORT` | `8000` | Port the FastAPI server listens on and publishes |
| `UI_PORT` | `5173` | Port the Vite dev server listens on and publishes |
| `SOURCE_ROOT` | `sources` | Root exposed by the source browser/seeder |
| `PIPELINE_RUNS_DIR` | `/tmp/pipeline_runs` | Run logs and artifact root |
| `LOG_DIR` | `logs` | Fallback logging root without a run |
| `INSECURE_TLS_DOMAINS` | empty | Comma-separated TLS-verification exceptions |
| `PARSER_METADATA_MAX_BYTES` | `262144` | Reject parser metadata over this size |
| `PARSER_INTERMEDIATE_MAX_BYTES` | `8388608` | Reject parser intermediate data over this size |
| `CHUNK_METADATA_MAX_BYTES` | `262144` | Reject chunk metadata over this size |

The five variables marked `required` are the minimum for a host run. `.env` for
Compose additionally needs the RabbitMQ/Postgres credentials and port variables
shown in [Installation](../getting-started/installation.md).

### Ports and interpolation

`SERVER_PORT` and `UI_PORT` are interpolated into `docker-compose.yml` from
`.env` (never `.env.docker`), which also re-injects `UI_PORT` into the `server`
and `ui` containers — so `.env` alone is enough to move either port. Vite reads
`UI_PORT` in `ui/vite.config.ts`, and the server derives its dev CORS allowlist
from `UI_PORT` through `UI_PORT + 2` because Vite increments when its port is
taken.

### Embedding providers are not env-configured

There are no embedding-provider environment variables. A provider, its model, and
its endpoint are chosen when the provider is created in the UI, and each pipeline
run snapshots them into `actor_configs.embed_chunks.provider`. Only the *form
defaults* for new providers are env-sourced: `OLLAMA_URL`, `OLLAMA_PORT`,
`OPENAI_BASE_URL`, and `RERANKER_PATH`.

## Host ports

| Port | Service |
| --- | --- |
| `5173` | UI (Vite), overridable via `UI_PORT` |
| `8000` | FastAPI server, overridable via `SERVER_PORT` |
| `6333` / `6334` | Qdrant REST / gRPC |
| `5432` | PostgreSQL |
| `5672` | RabbitMQ (AMQP) |
| `15672` | RabbitMQ management UI |
| `8080` | Incomplete `mcp` service (experimental) |

## Service URLs

| URL | What |
| --- | --- |
| <http://localhost:5173> | Web UI |
| <http://localhost:8000> | REST API |
| <http://localhost:8000/docs> | Interactive OpenAPI docs |
| <http://localhost:6333/dashboard> | Qdrant dashboard |
| <http://localhost:15672> | RabbitMQ management UI |

## Docker volumes and directories

Compose defines three named volumes for state — `postgres_data`, `qdrant_data`,
`rabbitmq_data` — plus an unused `ollama_data` volume. Run artifacts use a bind
mount rather than a named volume, so they are visible on the host.

- `SOURCE_ROOT` (`sources/`) — local XML inputs, bind-mounted into workers.
- `PIPELINE_RUNS_DIR` (`/tmp/pipeline_runs` in services) — bind-mounted to
  `tmp/pipeline_run/` on the host; holds run logs and raw/parsed artifacts. See
  the layout in
  [Domain model and persistence](../architecture/domain-model-and-persistence.md#filesystem).
