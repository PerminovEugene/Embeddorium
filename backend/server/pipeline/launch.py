"""Start a pipeline's indexing workflow over an already-prepared Dataset.

Called by the ``POST /pipeline-runs/{id}/launch`` handler. A pipeline **never
fetches or parses**: by the time this runs, the Dataset's canonical documents
already exist, produced once by Dataset preparation and shared by every pipeline
built on that Dataset.

Launching therefore means:

1. enumerate the Dataset's canonical documents;
2. register one ``pipeline_documents`` row per document (idempotent), which is
   this pipeline's private indexing state for that document;
3. publish one ``chunk_document`` message per document, keyed by
   ``(document_id, pipeline_id)``.

Because state and chunks are keyed by pipeline, two pipelines can index the same
prepared Dataset concurrently and independently, and relaunching one pipeline
re-enqueues only its own work.
"""

from __future__ import annotations

import logging
import uuid

import dramatiq

from backend.shared.clients.queue.pipeline_payloads import ChunkDocumentPayload
from backend.shared.clients.queue.queue_client import QueueClient
from backend.shared.clients.queue.queue_names import (
    CHUNK_DOCUMENT_ACTOR,
    CHUNK_DOCUMENT_QUEUE,
)
from backend.shared.storage.sql.sql_store import SqlStore

logger = logging.getLogger(__name__)

# Page size for walking the prepared corpus; a Dataset may hold many documents.
_PAGE_SIZE = 500


def launch_pipeline_index(
    *,
    pipeline_id: uuid.UUID,
    dataset_id: uuid.UUID,
    store: SqlStore,
    broker=None,
) -> int:
    """Enqueue indexing work for every prepared document of *dataset_id*.

    Returns the number of ``chunk_document`` messages enqueued.
    """
    if broker is None:
        # Build a local broker to enqueue on. We deliberately do NOT call
        # ``dramatiq.set_broker`` here: enqueueing uses this local instance
        # directly, and mutating the process-global broker would swap it out
        # from under whatever the app configured at startup.
        broker = QueueClient().create("pipeline_index_launch")

    pipeline_id_str = str(pipeline_id)
    count = 0
    offset = 0

    while True:
        documents = store.documents.list_by_dataset(
            dataset_id, limit=_PAGE_SIZE, offset=offset
        )
        if not documents:
            break

        for document in documents:
            # Idempotent: relaunching a pipeline reuses existing rows rather
            # than duplicating indexing state.
            store.pipeline_documents.ensure(pipeline_id, document.id)

            payload = ChunkDocumentPayload(
                document_id=document.id,
                pipeline_id=pipeline_id_str,
            )
            broker.enqueue(
                dramatiq.Message(
                    queue_name=CHUNK_DOCUMENT_QUEUE,
                    actor_name=CHUNK_DOCUMENT_ACTOR,
                    args=[],
                    kwargs=payload.to_actor_kwargs(),
                    options={},
                )
            )
            count += 1

        offset += len(documents)

    logger.info(
        "pipeline_index_launched pipeline_id=%s dataset_id=%s documents=%d",
        pipeline_id_str,
        dataset_id,
        count,
    )
    return count
