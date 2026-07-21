"""Cross-cutting: detect that a pipeline run has no more indexing work and
complete it.

A listener triggered from the tail of the **indexing** workflow, by two
producers:

* ``embed_chunks`` — fires every time an embed batch finishes. It is also what
  finalizes a ``pipeline_documents`` row to ``embedded`` once the last chunk
  *this pipeline* produced for that document is embedded.
* ``schedule_embeddings`` — finalizes a document that chunked down to nothing,
  since no embed batch will ever be scheduled for it.

Both triggers are needed because embedding is asynchronous relative to
per-document indexing state: the last embed of a run can finish either before
or after its owning row is finalized. Relying on one alone leaves a race where
the run is never completed. Firing from both, and always re-deriving completion
from the database rather than trusting message order, closes that race.

Completion is now derived purely from **pipeline-owned** state — the run's
``pipeline_documents`` rows and its own embed counters. It no longer consults
crawl targets at all: those are Dataset-preparation state, already finished
before this run started, and shared with every other pipeline on that Dataset.

Pure logic — no broker/dramatiq concerns, matching the other actor handlers.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone

from backend.shared.clients.queue.logging_middleware import log_message_skipped
from backend.shared.clients.queue.pipeline_payloads import TrackPipelineStatusPayload
from backend.shared.clients.queue.queue_names import (
    TRACK_PIPELINE_STATUS_ACTOR,
    TRACK_PIPELINE_STATUS_QUEUE,
)
from backend.shared.models import PipelineDocumentStatus
from backend.shared.storage.sql.sql_store import SqlStore

logger = logging.getLogger(__name__)


def track_pipeline_status(
    *,
    pipeline_id: str,
    store: SqlStore,
) -> None:
    """Complete *pipeline_id* if, and only if, no more indexing work is coming.

    A run is complete when both hold:

    1. No ``pipeline_documents`` row for this run is still un-indexed — every
       document this run registered has reached ``embedded`` (or ``failed``).
       A row in ``pending``/``chunking``/``chunked``/``embedding`` may still
       cause more embed batches, so it blocks completion.
    2. ``embeddings_completed >= embeddings_scheduled`` — every batch that was
       ever scheduled has also finished.

    Every early return here is a deliberate no-op, not an error: this actor
    is invoked far more often than a run actually completes (once per embed
    batch and once per processed target), so most invocations correctly find
    "not done yet" and return. The tracker re-reads everything it needs from
    the DB by ``pipeline_id`` alone.
    """
    try:
        run_id = uuid.UUID(pipeline_id)
    except (ValueError, TypeError):
        log_message_skipped(
            actor_name=TRACK_PIPELINE_STATUS_ACTOR,
            queue_name=TRACK_PIPELINE_STATUS_QUEUE,
            reason="invalid_pipeline_id",
            extra={"pipeline_id": pipeline_id},
        )
        return

    # Payload round-trip is a no-op today (there is nothing left to parse
    # beyond pipeline_id), but going through it keeps this handler consistent
    # with every other stage and gives future fields a natural home.
    TrackPipelineStatusPayload.from_actor_kwargs(pipeline_id=pipeline_id)

    run = store.pipeline_runs.get(run_id)
    if run is None or run.status != "running":
        # Already completed/failed, still pending, or unknown — nothing to do.
        # This is the common steady-state outcome once a run has completed:
        # later, redelivered or duplicate triggers land here and exit quietly.
        log_message_skipped(
            actor_name=TRACK_PIPELINE_STATUS_ACTOR,
            queue_name=TRACK_PIPELINE_STATUS_QUEUE,
            reason="run_not_running",
            extra={
                "pipeline_id": pipeline_id,
                "status": run.status if run is not None else None,
            },
        )
        return

    active = store.pipeline_documents.count_by_pipeline_in_status(
        run_id,
        [
            PipelineDocumentStatus.PENDING,
            PipelineDocumentStatus.CHUNKING,
            PipelineDocumentStatus.CHUNKED,
            PipelineDocumentStatus.EMBEDDING,
        ],
    )
    if active > 0:
        # More documents may still schedule embed batches.
        return

    if run.embeddings_completed < run.embeddings_scheduled:
        # Every target is done, but embeds triggered by the last few targets
        # haven't all finished yet.
        return

    completed = store.pipeline_runs.complete_if_running(
        run_id, finished_at=datetime.now(tz=timezone.utc)
    )
    if completed is not None:
        logger.info(
            "pipeline_run_completed pipeline_id=%s embeddings_scheduled=%s embeddings_completed=%s",
            pipeline_id,
            run.embeddings_scheduled,
            run.embeddings_completed,
        )
