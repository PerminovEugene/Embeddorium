"""Shared helpers for the ingestion-pipeline actor tests.

Every stage handler takes an injected ``store`` (and sometimes a fetcher /
splitter). These helpers build a MagicMock store whose ``unit_of_work()`` behaves
as a context manager yielding an inspectable ``uow`` mock, so tests can assert
exactly which transactional writes a stage performed.
"""

from __future__ import annotations

import uuid
from unittest.mock import MagicMock

import dramatiq

from backend.shared.models import (
    CrawlTarget,
    CrawlTargetStatus,
    PipelineDocument,
    PipelineDocumentStatus,
)


def make_target(
    *,
    status: CrawlTargetStatus = CrawlTargetStatus.QUEUED,
    url: str = "https://example.com",
    target_id: uuid.UUID | None = None,
    depth: int = 0,
) -> CrawlTarget:
    return CrawlTarget(
        id=target_id or uuid.uuid4(),
        original_url=url,
        normalized_url=url + "/",
        status=status,
        depth=depth,
    )


def make_store(*, acquired: CrawlTarget | None = None) -> MagicMock:
    """Build a mock store. ``acquired`` is what ``crawl_targets.acquire`` returns
    (None simulates losing the processing lock)."""
    store = MagicMock()
    store.crawl_targets.acquire.return_value = acquired

    uow = MagicMock()
    cm = store.unit_of_work.return_value
    cm.__enter__.return_value = uow
    cm.__exit__.return_value = False
    return store


def make_pipeline_document(
    *,
    pipeline_id: uuid.UUID,
    document_id: uuid.UUID,
    status: PipelineDocumentStatus = PipelineDocumentStatus.PENDING,
) -> PipelineDocument:
    return PipelineDocument(
        id=uuid.uuid4(),
        pipeline_id=pipeline_id,
        document_id=document_id,
        status=status,
    )


def make_indexing_store(*, acquired: PipelineDocument | None = None) -> MagicMock:
    """Mock store for the pipeline-indexing workflow.

    Indexing stages lock a ``pipeline_documents`` row rather than a crawl
    target, so ``acquired`` is what ``pipeline_documents.acquire`` returns
    (None simulates losing the lock to another delivery).
    """
    store = MagicMock()
    store.pipeline_documents.acquire.return_value = acquired

    uow = MagicMock()
    cm = store.unit_of_work.return_value
    cm.__enter__.return_value = uow
    cm.__exit__.return_value = False
    return store


def uow_of(store: MagicMock) -> MagicMock:
    return store.unit_of_work.return_value.__enter__.return_value


def outbox_events(uow: MagicMock):
    """All OutboxEvent objects passed to uow.add_outbox(...)."""
    return [c.args[0] for c in uow.add_outbox.call_args_list]


def outbox_for_queue(uow: MagicMock, queue: str):
    return [e for e in outbox_events(uow) if e.queue_name == queue]


def published_messages(broker: MagicMock) -> list[dramatiq.Message]:
    return [c.args[0] for c in broker.enqueue.call_args_list]
