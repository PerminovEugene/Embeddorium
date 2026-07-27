"""Dataset preparation, terminal stage: schedule discovered links to the frontier.

Acquires the target (PARSED/SCHEDULING → SCHEDULING) and, in one transaction,
writes one frontier outbox event per pending discovered link (deduped per link),
marks those links scheduled, finalizes the target to PROCESSED, and pokes
``track_dataset_preparation``. Because the frontier events live in the same
committed transaction as that status change, downstream work is durable and
recoverable before this stage is considered done.

A target is PROCESSED here as soon as its source has been parsed and its
outgoing links scheduled — preparation is complete for it. Crawl targets carry
**no chunk/embed progress at all** any more: that is pipeline-owned state on
``pipeline_documents``, advanced by a pipeline's indexing workflow. This is what
lets Dataset preparation finish without ever creating chunks, embeddings, or a
vector collection.

Links come from ``parse_source`` parser output, so this stage — and discovery as
a whole — works with no chunker involved.
"""

from __future__ import annotations

import logging
from typing import Optional
from uuid import UUID

from backend.shared.clients.queue.logging_middleware import log_message_skipped
from backend.shared.clients.queue.pipeline_payloads import (
    ScheduleDiscoveredLinksPayload,
    TrackDatasetPreparationPayload,
)
from backend.shared.clients.queue.queue_names import (
    SCHEDULE_DISCOVERED_LINKS_ACTOR,
    SCHEDULE_DISCOVERED_LINKS_QUEUE,
    TRACK_DATASET_PREPARATION_ACTOR,
    TRACK_DATASET_PREPARATION_QUEUE,
    VALIDATE_SOURCE_ACTOR,
    VALIDATE_SOURCE_QUEUE,
)
from backend.shared.models import CrawlTargetStatus, OutboxEvent
from backend.shared.pipeline.actor_config import load_prep_config
from backend.shared.storage.sql.sql_store import SqlStore

logger = logging.getLogger(__name__)


def schedule_discovered_links(
    *,
    crawl_target_id: str,
    dataset_id: Optional[str] = None,
    store: SqlStore,
) -> None:
    payload = ScheduleDiscoveredLinksPayload.from_actor_kwargs(
        crawl_target_id=crawl_target_id, dataset_id=dataset_id
    )
    target_id: UUID = payload.crawl_target_id

    target = store.crawl_targets.acquire(
        target_id=target_id,
        from_statuses=[CrawlTargetStatus.PARSED, CrawlTargetStatus.SCHEDULING],
        to_status=CrawlTargetStatus.SCHEDULING,
    )
    if target is None:
        log_message_skipped(
            actor_name=SCHEDULE_DISCOVERED_LINKS_ACTOR,
            queue_name=SCHEDULE_DISCOVERED_LINKS_QUEUE,
            reason="not_in_processable_state",
            extra={"crawl_target_id": str(target_id)},
        )
        return

    # follow_child_links gates whether discovered links are scheduled back to
    # the frontier at all; when off, the target is still finalized below, just
    # with no outgoing links. This is Dataset-owned preparation config.
    settings = load_prep_config(store, payload.dataset_id).schedule_discovered_links

    depth_limit_reached = target.depth >= settings.max_depth
    if depth_limit_reached:
        logger.info(
            "crawl_depth_limit_reached target_id=%s depth=%d max_depth=%d",
            target_id,
            target.depth,
            settings.max_depth,
        )

    document = store.documents.get_by_crawl_target(target_id)
    pending = (
        store.discovered_links.list_pending_by_document(document.id)
        if (
            document is not None
            and settings.follow_child_links
            and not depth_limit_reached
        )
        else []
    )

    with store.unit_of_work() as uow:
        scheduled_ids = []
        for link in pending:
            frontier_payload = {
                "url": link.raw_url,
                "parent_document_id": str(link.source_document_id),
                "parent_chunk_id": None,
                "dataset_id": payload.dataset_id,
            }
            uow.add_outbox(
                OutboxEvent(
                    queue_name=VALIDATE_SOURCE_QUEUE,
                    actor_name=VALIDATE_SOURCE_ACTOR,
                    payload=frontier_payload,
                    dedup_key=f"frontier:{link.id}",
                )
            )
            scheduled_ids.append(link.id)

        uow.mark_links_scheduled(scheduled_ids)

        # Preparation for this source is done the moment it is parsed and its
        # links are scheduled — there is no embed work to wait on.
        uow.set_status(target_id, CrawlTargetStatus.PROCESSED)

        if payload.dataset_id is not None:
            track_payload = TrackDatasetPreparationPayload(
                dataset_id=UUID(payload.dataset_id)
            )
            uow.add_outbox(
                OutboxEvent(
                    queue_name=TRACK_DATASET_PREPARATION_QUEUE,
                    actor_name=TRACK_DATASET_PREPARATION_ACTOR,
                    payload=track_payload.to_actor_kwargs(),
                    dedup_key=f"track_prep:{payload.dataset_id}:{target_id}",
                )
            )
