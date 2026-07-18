# Troubleshooting

Operational recovery for common local problems. For ingestion-specific issues
(stalled runs, skipped sources), see
[Troubleshoot ingestion](../guides/ingestion/troubleshoot-ingestion.md).

## The stack does not start

```sh
docker compose ps
docker compose logs migrate
docker compose logs postgres
docker compose logs rabbitmq
```

Workers depend on a healthy RabbitMQ and a successful `migrate` job. The most
common local causes are missing `.env` credentials and occupied host ports.

## Ports already in use

The stack publishes `5173`, `8000`, `6333`, `6334`, `5432`, `5672`, and `15672`.
Free the conflicting port or move the UI/API with `UI_PORT` / `SERVER_PORT` in
`.env` (see [Configuration](configuration.md)). The other ports are fixed in
`docker-compose.yml`.

## RabbitMQ connection failures

The backend needs RabbitMQ variables at import time. Confirm the `rabbitmq`
service is healthy (`docker compose ps`) and that `.env` (host runs) or
`.env.docker` (containers) has matching credentials and vhost. Workers wait for
RabbitMQ health before consuming.

## PostgreSQL connection problems

Check `docker compose logs postgres`. Most database dependencies use
`service_started`, not a health check, and the `migrate` entry point retries the
database up to 60 times at one-second intervals. If connections are exhausted,
stop extra host processes that opened their own pools; the server and workers
each maintain their own pool.

## Qdrant connectivity or collection mismatch

Confirm Qdrant is reachable at `QDRANT_URL` (default `http://localhost:6333`) and
open the dashboard at <http://localhost:6333/dashboard>. Collections are named
per dataset (`BASE_<dataset-name>_qwen_embed_8b`) and are created only when
absent — an existing collection is **not** recreated with a new vector size or
distance. A run whose embedding dimension or metric differs from an existing
collection needs a distinct dataset name or a collection cleanup.

## Ollama not reachable from containers

The embedding worker runs inside Docker, where `localhost` is the worker
container. For Ollama on a Docker Desktop host, configure the saved provider with
`http://host.docker.internal` and port `11434`.

## Embedding model errors

Embedding runs with exactly the provider snapshot stored on the run and fails
loudly if the run has none. Confirm the provider's model is served and reachable
from the worker container, and that its vector dimension matches the target
collection. The OpenAI client sets no explicit HTTP timeout, and the Ollama
client relies on its library's timeout behavior.

## Keyword search returns nothing

If the migration that builds the BM25 extension/index failed, the keyword path
cannot run. Inspect `docker compose logs migrate` and `docker compose logs
postgres`. The custom Postgres image is required because it builds and preloads
`pg_textsearch`.

## Reset local state

```sh
docker compose down -v      # remove named Compose volumes
scripts/full-clean.sh       # purge queues, drop Qdrant collections, reset schema, rebuild workers
```

`full-clean.sh` is destructive to local data.

## MCP server

The `mcp` service runs `backend/mcp/server.py`, which is incomplete and cannot
currently be imported, so that container is expected to fail. Use the web UI or
REST API. See
[Scope and limitations](../product/scope-and-limitations.md).
