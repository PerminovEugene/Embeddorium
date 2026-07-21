"""chunk_document is a pure pipeline-indexing stage.

It reads a canonical Dataset document (never modifying it), produces
pipeline-owned chunks, and does no link extraction or crawling.
"""

import uuid
from unittest.mock import MagicMock

from backend.actors.chunk_document_actor import chunk_document
from backend.plugins.chunkers.base import Chunk
from backend.shared.clients.queue.queue_names import SCHEDULE_EMBEDDINGS_QUEUE
from backend.shared.models import Document, PipelineDocumentStatus
from backend.tests.actors.pipeline_helpers import (
    make_indexing_store,
    make_pipeline_document,
    outbox_for_queue,
    uow_of,
)


def _chunker(chunks: list[Chunk]) -> MagicMock:
    chunker = MagicMock()
    chunker.chunk.return_value = chunks
    return chunker


def _store_with_document(*, pipeline_id, doc_id, saved_chunks):
    pipeline_doc = make_pipeline_document(pipeline_id=pipeline_id, document_id=doc_id)
    store = make_indexing_store(acquired=pipeline_doc)
    store.documents.get.return_value = Document(
        id=doc_id, source_url="https://emta.ee/", text_path=None
    )
    store.source_fetches.get_by_crawl_target.return_value = None
    uow_of(store).upsert_chunks.return_value = saved_chunks
    return store


def test_lock_not_acquired_skips():
    store = make_indexing_store(acquired=None)

    chunk_document(
        document_id=str(uuid.uuid4()),
        pipeline_id=str(uuid.uuid4()),
        store=store,
        chunker=_chunker([]),
    )

    store.documents.get.assert_not_called()
    store.unit_of_work.assert_not_called()


def test_happy_path_upserts_pipeline_scoped_chunks_and_enqueues_embeddings():
    pipeline_id = uuid.uuid4()
    doc_id = uuid.uuid4()
    saved_chunks = [
        MagicMock(id=uuid.uuid4(), document_id=doc_id, chunk_index=0),
    ]
    store = _store_with_document(
        pipeline_id=pipeline_id, doc_id=doc_id, saved_chunks=saved_chunks
    )
    chunker = _chunker(
        [Chunk(text="c0 [Decl](https://emta.ee/decl)", start_offset=0, end_offset=31)]
    )

    chunk_document(
        document_id=str(doc_id),
        pipeline_id=str(pipeline_id),
        store=store,
        chunker=chunker,
    )

    uow = uow_of(store)

    # Chunks carry sequential indices, are stamped with the owning pipeline so
    # two pipelines chunking one document keep independent sets, and keep the
    # chunker's offsets — which reference the canonical Dataset document.
    chunk_models = uow.upsert_chunks.call_args.args[0]
    assert [c.chunk_index for c in chunk_models] == [0]
    assert chunk_models[0].document_id == doc_id
    assert chunk_models[0].pipeline_id == pipeline_id
    assert chunk_models[0].start_offset == 0
    assert chunk_models[0].end_offset == 31

    # Indexing state advances on this pipeline's row only.
    uow.set_pipeline_document_status.assert_called_once()
    assert (
        uow.set_pipeline_document_status.call_args.kwargs["status"]
        == PipelineDocumentStatus.CHUNKED
    )

    embed_events = outbox_for_queue(uow, SCHEDULE_EMBEDDINGS_QUEUE)
    assert len(embed_events) == 1
    assert embed_events[0].dedup_key == f"sched_embed:{pipeline_id}:{doc_id}"


def test_chunker_never_extracts_discovered_links():
    """Link discovery is Dataset-preparation work owned by parse_source.

    Even a chunk whose text contains a link must not produce discovered links
    here — otherwise changing the chunker would change the Dataset's sources.
    """
    pipeline_id = uuid.uuid4()
    doc_id = uuid.uuid4()
    store = _store_with_document(
        pipeline_id=pipeline_id, doc_id=doc_id, saved_chunks=[]
    )
    chunker = _chunker([Chunk(text="c0 [x](https://emta.ee/x)")])

    chunk_document(
        document_id=str(doc_id),
        pipeline_id=str(pipeline_id),
        store=store,
        chunker=chunker,
    )

    uow = uow_of(store)
    uow.upsert_discovered_links.assert_not_called()
    assert outbox_for_queue(uow, SCHEDULE_EMBEDDINGS_QUEUE)


def test_two_pipelines_chunk_the_same_document_independently():
    """The core multi-pipeline guarantee: one prepared document, two pipelines,
    two disjoint chunk sets, neither touching the other's state."""
    doc_id = uuid.uuid4()
    pipeline_a, pipeline_b = uuid.uuid4(), uuid.uuid4()

    produced = {}
    for pipeline_id, text in ((pipeline_a, "A"), (pipeline_b, "B")):
        store = _store_with_document(
            pipeline_id=pipeline_id, doc_id=doc_id, saved_chunks=[]
        )
        chunk_document(
            document_id=str(doc_id),
            pipeline_id=str(pipeline_id),
            store=store,
            chunker=_chunker([Chunk(text=text)]),
        )
        produced[pipeline_id] = uow_of(store).upsert_chunks.call_args.args[0]

        # Each pipeline locks only its own (pipeline, document) row.
        assert store.pipeline_documents.acquire.call_args.kwargs["pipeline_id"] == (
            pipeline_id
        )

    # Same canonical document, different owning pipelines, different text.
    assert produced[pipeline_a][0].document_id == doc_id
    assert produced[pipeline_b][0].document_id == doc_id
    assert produced[pipeline_a][0].pipeline_id == pipeline_a
    assert produced[pipeline_b][0].pipeline_id == pipeline_b
    assert produced[pipeline_a][0].text != produced[pipeline_b][0].text
