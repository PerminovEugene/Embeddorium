"""Pipeline indexing, stage 2: schedule embedding jobs for a document's chunks.

Acquires this pipeline's ``pipeline_documents`` row (CHUNKED/EMBEDDING →
EMBEDDING) and, in one transaction, writes one embed outbox event per batch of
*this pipeline's* chunks for the document (deduped per batch). Idempotent:
re-running emits the same dedup keys, so no duplicate embedding jobs.

Each batch whose outbox event is newly inserted also bumps the run's
``embeddings_scheduled`` counter, which ``track_pipeline_status`` compares
against ``embeddings_completed`` (bumped by ``embed_chunks``) to detect when a
run has no more embed work outstanding.

Unlike the pre-split version, this stage no longer schedules discovered links —
link processing is Dataset-preparation work that already finished before any
pipeline started indexing.
"""

from __future__ import annotations

import uuid
from uuid import UUID

from backend.shared.clients.queue.embed_chunks_payload import EmbedChunksPayload
from backend.shared.clients.queue.logging_middleware import log_message_skipped
from backend.shared.clients.queue.pipeline_payloads import ScheduleEmbeddingsPayload
from backend.shared.clients.queue.queue_names import (
    EMBED_CHUNKS_ACTOR,
    EMBED_CHUNKS_QUEUE,
    SCHEDULE_EMBEDDINGS_ACTOR,
    SCHEDULE_EMBEDDINGS_QUEUE,
)
from backend.shared.models import (
    OutboxEvent,
    PipelineDocumentStatus,
    ScheduleEmbeddingsSettings,
)
from backend.shared.pipeline.actor_config import load_actor_configs
from backend.shared.storage.sql.sql_store import SqlStore

# Default batch size; overridden per-run by the schedule_embeddings actor config.
BATCH_SIZE = 32


def schedule_embeddings(
    *,
    document_id: str,
    pipeline_id: str,
    store: SqlStore,
) -> None:
    payload = ScheduleEmbeddingsPayload.from_actor_kwargs(
        document_id=document_id, pipeline_id=pipeline_id
    )
    doc_id: UUID = payload.document_id
    pipeline_uuid = UUID(payload.pipeline_id)

    pipeline_doc = store.pipeline_documents.acquire(
        pipeline_id=pipeline_uuid,
        document_id=doc_id,
        from_statuses=[
            PipelineDocumentStatus.CHUNKED,
            PipelineDocumentStatus.EMBEDDING,
        ],
        to_status=PipelineDocumentStatus.EMBEDDING,
    )
    if pipeline_doc is None:
        log_message_skipped(
            actor_name=SCHEDULE_EMBEDDINGS_ACTOR,
            queue_name=SCHEDULE_EMBEDDINGS_QUEUE,
            reason="not_in_processable_state",
            extra={"document_id": str(doc_id), "pipeline_id": payload.pipeline_id},
        )
        return

    # Only this pipeline's chunks for the document — another pipeline's chunks
    # for the same document are a separate, independent set.
    chunks = store.chunks.list_by_document_for_pipeline(doc_id, pipeline_uuid)

    # Batch size comes from this run's actor config (falls back to the default).
    cfg = load_actor_configs(store, payload.pipeline_id)
    settings = cfg.schedule_embeddings if cfg else ScheduleEmbeddingsSettings()
    batch_size = max(1, settings.batch_size)

    with store.unit_of_work() as uow:
        # Only newly-inserted events (not re-deliveries) bump the run's
        # embeddings_scheduled counter, so track_pipeline_status sees an exact
        # batch count even if this message is redelivered.
        newly_scheduled = 0
        for start in range(0, len(chunks), batch_size):
            batch = chunks[start : start + batch_size]
            embed_payload = EmbedChunksPayload(
                document_id=doc_id,
                chunk_ids=[chunk.id for chunk in batch],
                pipeline_id=payload.pipeline_id,
            )
            inserted = uow.add_outbox(
                OutboxEvent(
                    queue_name=EMBED_CHUNKS_QUEUE,
                    actor_name=EMBED_CHUNKS_ACTOR,
                    payload=embed_payload.to_actor_kwargs(),
                    dedup_key=f"embed:{payload.pipeline_id}:{doc_id}:{start}",
                )
            )
            if inserted:
                newly_scheduled += 1

        if newly_scheduled > 0:
            uow.increment_embeddings_scheduled(
                uuid.UUID(payload.pipeline_id), newly_scheduled
            )

        # A document that chunked down to nothing will never get an embed batch,
        # so finalize it here; otherwise embed_chunks finalizes it once the last
        # chunk is embedded.
        if not chunks:
            uow.set_pipeline_document_status(
                pipeline_id=pipeline_uuid,
                document_id=doc_id,
                status=PipelineDocumentStatus.EMBEDDED,
                stamp_completed_at=True,
            )
