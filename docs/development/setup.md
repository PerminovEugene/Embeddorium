# Development setup

This page is for contributors who want to run the backend and UI on the host.
For a container-only runtime, use [Installation](../getting-started/installation.md).
For every environment variable and default, see
[Configuration](../reference/configuration.md).

## Python

The package requires Python 3.11 or newer.

```sh
python3.11 -m venv .venv
source .venv/bin/activate
pip install -e '.[dev,server,web,embed]'
```

Optional extras exist for `mcp` and `agent`, but the current MCP server is
incomplete and is not a working development entry point.

Write a `.env` in the repository root with at least the five required variables
from [Configuration](../reference/configuration.md). Every host defaults to
`localhost` for a host run, so a `.env` that sets only those is enough to start.
Do not copy `.env.docker` into `.env`: its hosts are Compose service names
(`postgres`, `rabbitmq`, `qdrant`) that do not resolve outside the stack.

## Infrastructure

The backend requires Postgres and RabbitMQ variables at import time. Start the
configured services and run migrations:

```sh
docker compose up -d --build postgres rabbitmq qdrant
python -m backend.shared.storage.sql.migrate
```

The custom Postgres image is required for BM25 because it builds and preloads
`pg_textsearch`.

## Run the API

```sh
uvicorn backend.server.main:app --reload
```

Actors are normally developed through their Compose services so each queue has
the same process and mount layout as the full stack.

## Run the UI

```sh
cd ui
npm ci
npm run dev
```

`VITE_SERVER_URL` can override the API base URL; it defaults to
`http://localhost:8000`.

## Next

- [Repository structure](repository-structure.md)
- [Coding conventions](coding-conventions.md)
- [Testing](testing.md)
