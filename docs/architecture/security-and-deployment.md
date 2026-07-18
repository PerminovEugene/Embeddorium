# Security and deployment

Embeddorium is configured as a trusted local development system, not a hardened
deployment. The default Docker Compose stack and the unauthenticated API are
intended for a trusted local machine or a private network. Do not expose them to
an untrusted network.

## Deployment model

The Compose stack owns three named volumes (Postgres, Qdrant, RabbitMQ) and
bind-mounts run artifacts so they are visible on the host. It is the only
supported runtime; see
[System architecture](system-architecture.md) for services and
[Configuration](../reference/configuration.md) for ports and variables.

PostgreSQL major-version changes require an explicit operator migration: the
current image is PostgreSQL 17 and will not start on a volume initialized by
PostgreSQL 16 without `pg_dump`/restore or `pg_upgrade`.

## Current controls

- Web fetch TLS verification is on by default. A run can disable it, and
  `INSECURE_TLS_DOMAINS` can allowlist domains for insecure TLS.
- Web responses are limited to 10 MiB and supported text/XML MIME types.
- Discovered web links are restricted to the parent document's origin.
- The source browser resolves paths under `SOURCE_ROOT` and rejects traversal.
- SQL BM25 queries bind query text and pipeline IDs as parameters.
- Provider API keys are accepted as config and sent as bearer credentials to
  compatible endpoints.

## Known exposure

- FastAPI has no authentication or authorization.
- CORS allows credentials for localhost UI origins on `UI_PORT` through
  `UI_PORT + 2` (by default 5173–5175).
- Qdrant, Postgres, RabbitMQ, RabbitMQ management, API, and UI ports are
  published to the host by Compose.
- `.env.docker` contains development credentials; they must not be treated as
  production secrets.
- Provider configuration, including API keys, is stored in PostgreSQL JSON and
  returned by provider GET endpoints, so the UI can read it.
- Local dataset APIs accept absolute paths for administrative use. The browse
  endpoint is root-confined, but the seeder deliberately passes absolute paths
  through.
- There is no request rate limiting, audit-log policy, secret redaction
  contract, network policy, encryption-at-rest setup, or CSRF protection layer.

A production threat model and hardening guide are not present. See
[Scope and limitations](../product/scope-and-limitations.md).
