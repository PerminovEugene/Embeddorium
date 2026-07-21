"""schedule_embeddings is a pipeline-indexing stage keyed by (document, pipeline).

It batches only *this pipeline's* chunks for a canonical Dataset document, and
no longer schedules discovered links — link processing is Dataset-preparation
work that finished before any pipeline started indexing.
"""

import uuid

from backend.actors.schedule_embeddings_actor import BATCH_SIZE, schedule_embeddings
from backend.shared.clients.queue.queue_names import (
    EMBED_CHUNKS_QUEUE,
    SCHEDULE_DISCOVERED_LINKS_QUEUE,
)
from backend.shared.models import DocumentChunk, PipelineDocumentStatus
from backend.tests.actors.pipeline_helpers import (
    make_indexing_store,
    make_pipeline_document,
    outbox_for_queue,
    uow_of,
)


def _chunks(doc_id, pipeline_id, n):
    return [
        DocumentChunk(
            id=uuid.uuid4(),
            document_id=doc_id,
            pipeline_id=pipeline_id,
            text=f"c{i}",
            chunk_index=i,
        )
        for i in range(n)
    ]


def _store(*, pipeline_id, doc_id, chunks):
    pipeline_doc = make_pipeline_document(
        pipeline_id=pipeline_id,
        document_id=doc_id,
        status=PipelineDocumentStatus.CHUNKED,
    )
    store = make_indexing_store(acquired=pipeline_doc)
    store.chunks.list_by_document_for_pipeline.return_value = chunks
    return store


def test_lock_not_acquired_skips():
    store = make_indexing_store(acquired=None)

    schedule_embeddings(
        document_id=str(uuid.uuid4()),
        pipeline_id=str(uuid.uuid4()),
        store=store,
    )

    store.unit_of_work.assert_not_called()


def test_single_batch_emits_one_embed_event_and_no_link_scheduling():
    pipeline_id = uuid.uuid4()
    doc_id = uuid.uuid4()
    chunks = _chunks(doc_id, pipeline_id, 2)
    store = _store(pipeline_id=pipeline_id, doc_id=doc_id, chunks=chunks)

    schedule_embeddings(
        document_id=str(doc_id), pipeline_id=str(pipeline_id), store=store
    )

    uow = uow_of(store)
    embed_events = outbox_for_queue(uow, EMBED_CHUNKS_QUEUE)
    assert len(embed_events) == 1
    assert embed_events[0].payload["chunk_ids"] == [str(c.id) for c in chunks]
    # Dedup key is pipeline-scoped so two pipelines indexing one document do not
    # collide on the outbox.
    assert embed_events[0].dedup_key == f"embed:{pipeline_id}:{doc_id}:0"

    # Indexing must not touch the Dataset's crawl frontier.
    assert outbox_for_queue(uow, SCHEDULE_DISCOVERED_LINKS_QUEUE) == []


def test_only_this_pipelines_chunks_are_batched():
    pipeline_id = uuid.uuid4()
    doc_id = uuid.uuid4()
    store = _store(
        pipeline_id=pipeline_id, doc_id=doc_id, chunks=_chunks(doc_id, pipeline_id, 2)
    )

    schedule_embeddings(
        document_id=str(doc_id), pipeline_id=str(pipeline_id), store=store
    )

    store.chunks.list_by_document_for_pipeline.assert_called_once_with(
        doc_id, pipeline_id
    )


def test_multiple_batches_emit_distinct_dedup_keys():
    pipeline_id = uuid.uuid4()
    doc_id = uuid.uuid4()
    store = _store(
        pipeline_id=pipeline_id,
        doc_id=doc_id,
        chunks=_chunks(doc_id, pipeline_id, BATCH_SIZE + 1),
    )

    schedule_embeddings(
        document_id=str(doc_id), pipeline_id=str(pipeline_id), store=store
    )

    uow = uow_of(store)
    embed_events = outbox_for_queue(uow, EMBED_CHUNKS_QUEUE)
    assert [e.dedup_key for e in embed_events] == [
        f"embed:{pipeline_id}:{doc_id}:0",
        f"embed:{pipeline_id}:{doc_id}:{BATCH_SIZE}",
    ]


def test_increments_embeddings_scheduled_by_batch_count():
    pipeline_id = uuid.uuid4()
    doc_id = uuid.uuid4()
    store = _store(
        pipeline_id=pipeline_id,
        doc_id=doc_id,
        chunks=_chunks(doc_id, pipeline_id, BATCH_SIZE + 1),
    )

    schedule_embeddings(
        document_id=str(doc_id), pipeline_id=str(pipeline_id), store=store
    )

    uow = uow_of(store)
    # Two batches were emitted (BATCH_SIZE + 1 chunks), so the scheduled counter
    # advances by exactly two.
    uow.increment_embeddings_scheduled.assert_called_once_with(pipeline_id, 2)


def test_document_with_no_chunks_is_finalized_immediately():
    """No embed batch will ever run for it, so it must not block completion."""
    pipeline_id = uuid.uuid4()
    doc_id = uuid.uuid4()
    store = _store(pipeline_id=pipeline_id, doc_id=doc_id, chunks=[])

    schedule_embeddings(
        document_id=str(doc_id), pipeline_id=str(pipeline_id), store=store
    )

    uow = uow_of(store)
    assert outbox_for_queue(uow, EMBED_CHUNKS_QUEUE) == []
    uow.set_pipeline_document_status.assert_called_once()
    assert (
        uow.set_pipeline_document_status.call_args.kwargs["status"]
        == PipelineDocumentStatus.EMBEDDED
    )
