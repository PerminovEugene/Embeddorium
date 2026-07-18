# Troubleshoot ingestion

Diagnose runs that fail to start, stall, or skip sources. For stack-level
problems (services not starting, port conflicts, broker or database
connectivity), see [Troubleshooting](../../reference/troubleshooting.md).

## A run stays `running`

Confirm all actor services and `worker-outbox-dispatcher` are running, then read
the stage logs:

```sh
docker compose logs worker-outbox-dispatcher
docker compose logs worker-embed-chunks
docker compose logs worker-track-pipeline-status
```

Use `GET /pipeline-runs/{id}/targets` or **Indexing Runs** to find the target
still in an active state. Downstream stages are published from the transactional
outbox, so a stopped dispatcher stalls the whole run without failing it.

A `failed_*` or `skipped*` target is terminal and does not by itself prevent the
run from completing.

## A source was skipped

Permanent conditions update the target status instead of retrying:

- `skipped_unsupported` — unsupported MIME type or no matching parser.
- `skipped` with reason `not_relevant` — the keyword filter excluded it.
- `failed_permanent` — a permanent fetch error.
- `failed_transient` — a transient fetch error surfaced after retries.

Every actor declares `max_retries=3`; transient conditions (connection or
timeout during fetch, or rows not yet visible) are retried with backoff before
becoming terminal.

## Unsupported content

Built-in web parsing supports HTML/XHTML, plain text, and XML. The parser
selector lists `pdf`, but no PDF parser plugin exists, so PDF sources are
skipped as unsupported. Local ingestion accepts `*.xml` only.

## Keyword search returns nothing

If the migration that builds the BM25 extension and index failed, keyword search
cannot run. Inspect the `migrate` and `postgres` service logs.

## Inspect artifacts

Under Compose, raw and parsed files are bind-mounted under `tmp/pipeline_run/`.
Run folders are named `<run-id>` or `<run-id>__<run-name>`; each source has
`raw/` and `parsed/` children. Comparing them against the chunks in the database
shows exactly what each stage produced.

## Reset local state

`scripts/full-clean.sh` purges RabbitMQ messages, deletes every Qdrant
collection, resets PostgreSQL, clears logs, and rebuilds the workers. It is
destructive to local data. `docker compose down -v` removes the named Compose
volumes instead.
