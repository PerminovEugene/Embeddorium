"""Wipe every artifact this deployment has produced, across all four stores.

Why this exists
---------------
``reset_dataset_corpus`` clears one Dataset so it can be prepared again. There
was no counterpart for the state *around* the datasets — providers, pipelines,
runs, saved searches, evaluation sets, the queues still holding messages from a
half-finished run — so the only way to get back to a clean stack was to tear
down the Docker volumes by hand. This is that operation, exposed as one call:
the workspace as if nothing had ever been ingested.

What gets removed
-----------------
* **Postgres** — every table in the ``public`` schema is truncated. Not a
  curated list: an enumeration would silently miss whatever table the next
  migration adds, and a "reset" that leaves rows behind is worse than none.
  Schema itself survives, so the server keeps running against it.
* **Qdrant** — every collection on the configured instance. Collection names
  embed the Dataset name and the embedding model, and Embeddorium has written
  under more than one naming scheme, so nothing short of "all of them" reliably
  clears the vectors whose chunk rows are about to be truncated away.
* **RabbitMQ** — every pipeline queue declared in ``queue_names``, plus the
  ``.DQ``/``.XQ`` delay and dead-letter queues Dramatiq derives from each.
  Purged *first*: a message still in flight would otherwise be consumed after
  the truncate and write fresh rows into the workspace we just emptied.
* **Files** — the contents of ``DATASETS_DIR`` and ``PIPELINE_RUNS_DIR``. The
  rows naming those files are gone, so leaving them behind strands them
  permanently.

Each store is wiped independently and its failure recorded rather than raised:
one unreachable backend must not leave the other three untouched, since the
caller's whole intent was to get rid of everything. The report says exactly what
happened per store, and the caller decides whether to retry.

Workers are not stopped. A worker mid-message can still write a row (or
re-create a collection) after its store has been cleared, so a reset run against
a busy stack may need a second pass — which is safe, the operation is
idempotent.
"""

from __future__ import annotations

import logging
import shutil
from dataclasses import dataclass, field
from pathlib import Path

import pika
from qdrant_client import QdrantClient
from sqlalchemy import text as sql_text

from backend.shared import config
from backend.shared.clients.queue import queue_names
from backend.shared.storage.sql.sql_store import SqlStore

logger = logging.getLogger(__name__)


@dataclass
class StoreWipe:
    """The outcome for one backing store.

    ``removed`` counts whatever that store measures in — rows, collections,
    messages, paths — and ``names`` lists what was cleared, so the UI can show
    the user what it actually destroyed rather than a bare number. ``error`` is
    set instead when the store could not be reached; the other stores are still
    wiped.
    """

    removed: int = 0
    names: list[str] = field(default_factory=list)
    error: str | None = None


@dataclass
class WipeReport:
    """Per-store outcome of one full reset."""

    postgres: StoreWipe
    qdrant: StoreWipe
    rabbitmq: StoreWipe
    files: StoreWipe

    @property
    def errors(self) -> list[str]:
        """Every store-level failure, in wipe order."""
        return [
            f"{label}: {store.error}"
            for label, store in (
                ("RabbitMQ", self.rabbitmq),
                ("Postgres", self.postgres),
                ("Qdrant", self.qdrant),
                ("Files", self.files),
            )
            if store.error
        ]


def wipe_everything(*, store: SqlStore, qdrant: QdrantClient | None) -> WipeReport:
    """Clear Postgres, Qdrant, RabbitMQ and the artifact tree.

    Args:
        store: The SQL store whose database is truncated.
        qdrant: Shared Qdrant client. ``None`` skips vector cleanup entirely —
            only for callers that provably have no collections (tests); a server
            request always passes the process-wide client.

    Returns:
        A :class:`WipeReport`; check ``report.errors`` for stores that failed.
    """
    # Queues first: draining them is what stops an in-flight message from
    # repopulating the tables and collections cleared immediately after.
    report = WipeReport(
        rabbitmq=_purge_queues(),
        postgres=_truncate_database(store),
        qdrant=_drop_collections(qdrant),
        files=_delete_artifacts(),
    )
    logger.info(
        "system_reset rows=%d collections=%d messages=%d paths=%d errors=%s",
        report.postgres.removed,
        report.qdrant.removed,
        report.rabbitmq.removed,
        report.files.removed,
        report.errors or "none",
    )
    return report


def pipeline_queue_names() -> list[str]:
    """Every RabbitMQ queue the pipeline uses, including Dramatiq's derivatives.

    Read off the ``*_QUEUE`` constants in ``queue_names`` rather than listed
    here, so a stage added later is purged without anyone remembering to update
    this module. Dramatiq routes retries through ``<queue>.DQ`` and gives up
    into ``<queue>.XQ``, and both hold real messages, so both are included.
    """
    names: list[str] = []
    for attr in sorted(dir(queue_names)):
        if not attr.endswith("_QUEUE"):
            continue
        base = getattr(queue_names, attr)
        names.extend([base, f"{base}.DQ", f"{base}.XQ"])
    return names


def _truncate_database(store: SqlStore) -> StoreWipe:
    """Truncate every table in the ``public`` schema, counting rows first.

    ``TRUNCATE`` reports nothing about what it removed, so the rows are counted
    in the same transaction beforehand — the count is what tells the user
    whether the reset was a no-op or wiped a corpus. ``CASCADE`` covers foreign
    keys between the tables, ``RESTART IDENTITY`` resets sequences so a fresh
    workspace numbers from the start again.
    """
    result = StoreWipe()
    try:
        with store.engine.begin() as conn:
            tables = [
                row[0]
                for row in conn.execute(
                    sql_text("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename")
                )
            ]
            if not tables:
                return result

            for table in tables:
                count = conn.execute(sql_text(f'SELECT count(*) FROM "{table}"')).scalar_one()
                result.removed += int(count)

            targets = ", ".join(f'"{table}"' for table in tables)
            conn.execute(sql_text(f"TRUNCATE TABLE {targets} RESTART IDENTITY CASCADE"))
            result.names = tables
    except Exception as exc:
        logger.exception("system_reset_postgres_failed")
        result.error = str(exc)
    return result


def _drop_collections(qdrant: QdrantClient | None) -> StoreWipe:
    """Delete every collection on the configured Qdrant instance."""
    result = StoreWipe()
    if qdrant is None:
        return result
    try:
        for collection in qdrant.get_collections().collections:
            qdrant.delete_collection(collection.name)
            result.removed += 1
            result.names.append(collection.name)
    except Exception as exc:
        logger.exception("system_reset_qdrant_failed")
        result.error = str(exc)
    return result


def _purge_queues() -> StoreWipe:
    """Purge every pipeline queue, reporting how many messages were dropped.

    Uses a short-lived pika connection rather than the server's Dramatiq broker:
    ``RabbitmqBroker.flush_all`` only touches queues that broker happens to have
    declared, which for the API process is whatever it enqueued to since boot —
    not the queues the workers filled.

    Each queue gets its own channel because purging one that was never declared
    is a 404 that kills the channel; on a stack that has never run a pipeline
    that is every queue, and one dead channel must not abort the rest.
    """
    result = StoreWipe()
    parameters = pika.ConnectionParameters(
        host=config.RABBITMQ_HOST,
        port=int(config.RABBITMQ_PORT),
        virtual_host=config.RABBITMQ_VHOST,
        credentials=pika.PlainCredentials(config.RABBITMQ_USER, config.RABBITMQ_PASSWORD),
    )
    try:
        connection = pika.BlockingConnection(parameters)
    except Exception as exc:
        logger.exception("system_reset_rabbitmq_unreachable")
        result.error = str(exc)
        return result

    try:
        for name in pipeline_queue_names():
            channel = connection.channel()
            try:
                frame = channel.queue_purge(name)
            except pika.exceptions.ChannelClosedByBroker:
                continue  # Queue was never declared; nothing to purge.
            count = int(frame.method.message_count)
            if count:
                result.removed += count
                result.names.append(f"{name} ({count})")
            channel.close()
    except Exception as exc:
        logger.exception("system_reset_rabbitmq_failed")
        result.error = str(exc)
    finally:
        connection.close()
    return result


def _delete_artifacts() -> StoreWipe:
    """Empty the dataset and pipeline-run artifact trees.

    The roots themselves are kept: they are configured mount points, and a
    worker that finds its output directory missing fails on the next write
    rather than recreating a path it does not own.
    """
    result = StoreWipe()
    for root in (Path(config.DATASETS_DIR), Path(config.PIPELINE_RUNS_DIR)):
        if not root.is_dir():
            continue
        try:
            for entry in root.iterdir():
                if entry.is_dir() and not entry.is_symlink():
                    shutil.rmtree(entry)
                else:
                    entry.unlink()
                result.removed += 1
            result.names.append(str(root))
        except Exception as exc:
            logger.exception("system_reset_files_failed root=%s", root)
            result.error = str(exc)
    return result
