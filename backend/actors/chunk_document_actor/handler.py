"""Pipeline indexing, stage 1: split a prepared Dataset document into chunks.

This is the entry point of the **indexing** workflow, which is entirely separate
from Dataset preparation. It is keyed by ``(document_id, pipeline_id)``: the
document is a canonical, already-prepared Dataset document that this pipeline
reads but never modifies, and all derived data it writes is pipeline-owned.

Acquires this pipeline's ``pipeline_documents`` row (PENDING/CHUNKING →
CHUNKING) as a per-(pipeline, document) lock, so two pipelines can chunk the
same document concurrently without contending, and retrying one pipeline cannot
disturb another. Builds a ``ChunkInput`` from the stored canonical parsed text
(plus, when available, the raw fetched content), runs it through the pipeline's
selected chunker plugin, and in one transaction upserts the chunks (unique on
``(pipeline_id, document_id, chunk_index)``), advances the row to CHUNKED and
writes the outbox event that triggers ``schedule_embeddings``.

This stage does **no** link extraction and no crawling — discovered links are a
Dataset-preparation concern owned by ``parse_source``. A chunker plugin only has
to implement one near-pure method: ``Chunker.chunk(ctx) -> list[Chunk]``. See
``backend/plugins/chunkers/base.py`` and ``registry.py``.
"""

from __future__ import annotations

import logging
from typing import Optional
from uuid import UUID

from backend.plugins.chunkers.base import (
    RESERVED_METADATA_KEYS,
    Chunker,
    ChunkInput,
    validate_parser_chunker_compatibility,
)
from backend.plugins.structured_data import validate_json_size
from backend.shared import config
from backend.shared.clients.queue.logging_middleware import log_message_skipped
from backend.shared.clients.queue.pipeline_payloads import (
    ChunkDocumentPayload,
    ScheduleEmbeddingsPayload,
)
from backend.shared.clients.queue.queue_names import (
    CHUNK_DOCUMENT_ACTOR,
    CHUNK_DOCUMENT_QUEUE,
    SCHEDULE_EMBEDDINGS_ACTOR,
    SCHEDULE_EMBEDDINGS_QUEUE,
)
from backend.shared.models import (
    DocumentChunk,
    OutboxEvent,
    PipelineDocumentStatus,
)
from backend.shared.pipeline.source_files import read_source_file
from backend.shared.storage.sql.sql_store import SqlStore

logger = logging.getLogger(__name__)


def _build_chunk_input(*, document, store: SqlStore) -> ChunkInput:
    """Load the canonical parsed text and, when available, the raw content.

    The raw content is re-read from disk via the persisted ``raw_content_path``
    on the document's source fetch — the structured tree (e.g. the parsed XML
    act) is lost once the parse stage flattens it into ``document.text_path`` —
    so structure-aware chunkers (e.g. ``legal_xml``) re-parse the raw bytes
    themselves. Both files are Dataset-owned artifacts read read-only here.
    ``raw_content`` is ``None`` when no fetch row or raw file exists, which
    every chunker must tolerate.
    """
    raw_content: Optional[str] = None
    if document.crawl_target_id is not None:
        fetch = store.source_fetches.get_by_crawl_target(document.crawl_target_id)
        if fetch is not None and fetch.raw_content_path:
            raw_content = read_source_file(fetch.raw_content_path) or None

    return ChunkInput(
        text=read_source_file(document.text_path),
        raw_content=raw_content,
        source_url=document.source_url,
        language=document.language or "en",
        content_type=document.content_type,
        document_id=str(document.id),
        document_metadata=dict(document.parser_metadata),
        parser_intermediate=document.parser_intermediate,
        parser_output_format=document.parser_output_format,
    )


def _merged_metadata(*, document, chunk, chunker_name: str) -> dict:
    document_keys = RESERVED_METADATA_KEYS.intersection(document.parser_metadata)
    chunk_keys = RESERVED_METADATA_KEYS.intersection(chunk.metadata)
    collisions = sorted(document_keys | chunk_keys)
    if collisions:
        logger.error(
            "reserved metadata collision rejected",
            extra={"chunker_name": chunker_name, "reserved_keys": collisions},
        )
        raise ValueError(
            f"{chunker_name} metadata for document {document.id} attempts to overwrite reserved keys: {collisions}"
        )
    merged = {**dict(document.parser_metadata), **dict(chunk.metadata)}
    validate_json_size(
        merged,
        limit=config.CHUNK_METADATA_MAX_BYTES,
        kind="chunk metadata",
        plugin_name=chunker_name,
        source=str(document.id),
    )
    return merged


def chunk_document(
    *,
    document_id: str,
    pipeline_id: str,
    store: SqlStore,
    chunker: Chunker,
) -> None:
    payload = ChunkDocumentPayload.from_actor_kwargs(
        document_id=document_id, pipeline_id=pipeline_id
    )
    doc_id: UUID = payload.document_id
    pipeline_uuid = UUID(payload.pipeline_id)

    # Per-(pipeline, document) lock: scoped to this pipeline's own row, so two
    # pipelines indexing the same document never block each other.
    pipeline_doc = store.pipeline_documents.acquire(
        pipeline_id=pipeline_uuid,
        document_id=doc_id,
        from_statuses=[
            PipelineDocumentStatus.PENDING,
            PipelineDocumentStatus.CHUNKING,
        ],
        to_status=PipelineDocumentStatus.CHUNKING,
    )
    if pipeline_doc is None:
        log_message_skipped(
            actor_name=CHUNK_DOCUMENT_ACTOR,
            queue_name=CHUNK_DOCUMENT_QUEUE,
            reason="not_in_processable_state",
            extra={"document_id": str(doc_id), "pipeline_id": payload.pipeline_id},
        )
        return

    document = store.documents.get(doc_id)
    if document is None:
        # The Dataset document should exist; treat its absence as transient so
        # Dramatiq retries rather than dropping work.
        store.pipeline_documents.acquire(
            pipeline_id=pipeline_uuid,
            document_id=doc_id,
            from_statuses=[PipelineDocumentStatus.CHUNKING],
            to_status=PipelineDocumentStatus.FAILED,
        )
        raise RuntimeError(f"dataset document missing: {doc_id}")

    ctx = _build_chunk_input(document=document, store=store)
    validate_parser_chunker_compatibility(document.parser_output_format, chunker.config)
    raw_chunks = chunker.chunk(ctx)

    # Chunks are pipeline-owned; stamp the producing pipeline so two pipelines
    # chunking the same canonical document keep independent, non-colliding chunk
    # sets. Offsets continue to reference the canonical Dataset document, which
    # is what keeps future evaluation addressable by document + offset.
    chunk_models = [
        DocumentChunk(
            document_id=doc_id,
            pipeline_id=pipeline_uuid,
            text=raw.text,
            chunk_index=index,
            chunk_type=raw.chunk_type,
            chunk_metadata=_merged_metadata(
                document=document, chunk=raw, chunker_name=chunker.config.name
            ),
            start_offset=raw.start_offset,
            end_offset=raw.end_offset,
        )
        for index, raw in enumerate(raw_chunks)
    ]
    logger.info(
        "document chunked",
        extra={
            "chunker_name": chunker.config.name,
            "parser_output_format": document.parser_output_format,
            "chunk_count": len(chunk_models),
            "pipeline_id": payload.pipeline_id,
        },
    )

    schedule_payload = ScheduleEmbeddingsPayload(
        document_id=doc_id,
        pipeline_id=payload.pipeline_id,
    )

    with store.unit_of_work() as uow:
        uow.upsert_chunks(chunk_models)
        uow.set_pipeline_document_status(
            pipeline_id=pipeline_uuid,
            document_id=doc_id,
            status=PipelineDocumentStatus.CHUNKED,
        )
        uow.add_outbox(
            OutboxEvent(
                queue_name=SCHEDULE_EMBEDDINGS_QUEUE,
                actor_name=SCHEDULE_EMBEDDINGS_ACTOR,
                payload=schedule_payload.to_actor_kwargs(),
                dedup_key=f"sched_embed:{payload.pipeline_id}:{doc_id}",
            )
        )
