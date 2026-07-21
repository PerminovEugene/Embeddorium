"""Cross-cutting: detect that a Dataset's preparation has drained and mark the
corpus prepared.

The preparation-side counterpart of ``track_pipeline_status``. It is triggered
from ``schedule_discovered_links`` every time a crawl target finishes, and
re-derives the completion condition from the database rather than trusting
message order — so it is correct regardless of which target finishes last and
harmless when re-delivered.

A Dataset is done preparing when
``crawl_targets.count_active_for_dataset(dataset_id) == 0``: every source has
either been parsed (PROCESSED) or will never be (skipped/failed). Note there is
no embed condition here at all — preparation completes without ever creating a
chunk, an embedding, or a vector collection. That is the whole point of the
Dataset boundary.

Outcome:

* any permanently failed source → ``prepared_with_errors`` (the successfully
  parsed documents are still usable and the Dataset is still indexable);
* otherwise → ``prepared``.

Pure logic — no broker/dramatiq concerns, matching the other actor handlers.
"""

from __future__ import annotations

import logging
import uuid

from backend.shared.clients.queue.logging_middleware import log_message_skipped
from backend.shared.clients.queue.pipeline_payloads import (
    TrackDatasetPreparationPayload,
)
from backend.shared.clients.queue.queue_names import (
    TRACK_DATASET_PREPARATION_ACTOR,
    TRACK_DATASET_PREPARATION_QUEUE,
)
from backend.shared.pipeline.corpus_identity import (
    compute_corpus_fingerprint,
)
from backend.shared.models import DatasetPreparationStatus
from backend.shared.storage.sql.sql_store import SqlStore

logger = logging.getLogger(__name__)


def track_dataset_preparation(
    *,
    dataset_id: str,
    store: SqlStore,
) -> None:
    """Mark *dataset_id* prepared if, and only if, its frontier has drained.

    Every early return is a deliberate no-op, not an error: this actor is
    invoked once per finished crawl target, so most invocations correctly find
    "not done yet" and return.
    """
    try:
        parsed_id = uuid.UUID(dataset_id)
    except (ValueError, TypeError):
        log_message_skipped(
            actor_name=TRACK_DATASET_PREPARATION_ACTOR,
            queue_name=TRACK_DATASET_PREPARATION_QUEUE,
            reason="invalid_dataset_id",
            extra={"dataset_id": dataset_id},
        )
        return

    TrackDatasetPreparationPayload.from_actor_kwargs(dataset_id=dataset_id)

    dataset = store.datasets.get(parsed_id)
    if dataset is None:
        log_message_skipped(
            actor_name=TRACK_DATASET_PREPARATION_ACTOR,
            queue_name=TRACK_DATASET_PREPARATION_QUEUE,
            reason="dataset_not_found",
            extra={"dataset_id": dataset_id},
        )
        return

    if dataset.preparation_status != DatasetPreparationStatus.PREPARING:
        # Already prepared/failed, or never started. Redelivered triggers that
        # land after completion exit quietly here.
        log_message_skipped(
            actor_name=TRACK_DATASET_PREPARATION_ACTOR,
            queue_name=TRACK_DATASET_PREPARATION_QUEUE,
            reason="dataset_not_preparing",
            extra={
                "dataset_id": dataset_id,
                "preparation_status": str(dataset.preparation_status),
            },
        )
        return

    if store.crawl_targets.count_active_for_dataset(parsed_id) > 0:
        # More sources are still being fetched/parsed, or may still discover
        # further links.
        return

    failed = store.crawl_targets.count_failed_for_dataset(parsed_id)
    status = (
        DatasetPreparationStatus.PREPARED_WITH_ERRORS
        if failed > 0
        else DatasetPreparationStatus.PREPARED
    )

    # Stamp the corpus fingerprint now that the canonical documents are final.
    # Evaluation Sets pinned to the previous fingerprint become detectably stale
    # from this moment — and, just as importantly, a re-preparation that
    # produced byte-identical text yields the same fingerprint and leaves those
    # sets valid, so unchanged corpora never force pointless re-annotation.
    fingerprint = compute_corpus_fingerprint(store, parsed_id)

    store.datasets.set_preparation_status(
        parsed_id, status, stamp_prepared_at=True, corpus_fingerprint=fingerprint
    )
    logger.info(
        "dataset_preparation_completed dataset_id=%s status=%s failed_sources=%d",
        dataset_id,
        status,
        failed,
    )
