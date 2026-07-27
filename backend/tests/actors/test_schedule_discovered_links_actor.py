"""schedule_discovered_links is the terminal Dataset-preparation stage.

It schedules discovered links back to the frontier and finalizes the crawl
target. Crucially it has **no embed coupling at all**: a source is PROCESSED as
soon as it is parsed and its links are scheduled, so a Dataset can finish
preparing without any chunk, embedding or vector collection existing.
"""

import uuid

from backend.actors.schedule_discovered_links_actor import schedule_discovered_links
from backend.shared.clients.queue.queue_names import (
    TRACK_DATASET_PREPARATION_QUEUE,
    VALIDATE_SOURCE_QUEUE,
)
from backend.shared.models import (
    CrawlTargetStatus,
    DiscoveredLink,
    DiscoveredLinkStatus,
    Document,
)
from backend.tests.actors.pipeline_helpers import (
    make_store,
    make_target,
    outbox_for_queue,
    uow_of,
)


def _link(doc_id, *, url="https://emta.ee/x") -> DiscoveredLink:
    return DiscoveredLink(
        id=uuid.uuid4(),
        source_document_id=doc_id,
        # Links are document-scoped now — discovery happens at parse time and
        # never involves a chunk.
        source_chunk_id=None,
        raw_url=url,
        normalized_url=url,
        status=DiscoveredLinkStatus.PENDING,
    )


def _store_with_document(target, *, doc_id=None, links=None):
    store = make_store(acquired=target)
    store.documents.get_by_crawl_target.return_value = Document(
        id=doc_id or uuid.uuid4(), source_url=target.original_url
    )
    store.discovered_links.list_pending_by_document.return_value = links or []
    return store


def test_lock_not_acquired_skips():
    store = make_store(acquired=None)

    schedule_discovered_links(crawl_target_id=str(uuid.uuid4()), store=store)

    store.unit_of_work.assert_not_called()


def test_schedules_links_marks_them_and_finalizes():
    target = make_target(status=CrawlTargetStatus.PARSED)
    doc_id = uuid.uuid4()
    links = [
        _link(doc_id, url="https://emta.ee/a"),
        _link(doc_id, url="https://emta.ee/b"),
    ]
    store = _store_with_document(target, doc_id=doc_id, links=links)

    schedule_discovered_links(crawl_target_id=str(target.id), store=store)

    uow = uow_of(store)
    frontier_events = outbox_for_queue(uow, VALIDATE_SOURCE_QUEUE)
    assert {e.payload["url"] for e in frontier_events} == {
        "https://emta.ee/a",
        "https://emta.ee/b",
    }
    assert [e.dedup_key for e in frontier_events] == [
        f"frontier:{link.id}" for link in links
    ]

    uow.mark_links_scheduled.assert_called_once_with([link.id for link in links])
    uow.set_status.assert_called_once_with(target.id, CrawlTargetStatus.PROCESSED)


def test_depth_limit_finalizes_without_scheduling_child_links():
    target = make_target(status=CrawlTargetStatus.PARSED, depth=3)
    doc_id = uuid.uuid4()
    store = _store_with_document(target, doc_id=doc_id, links=[_link(doc_id)])

    schedule_discovered_links(crawl_target_id=str(target.id), store=store)

    store.discovered_links.list_pending_by_document.assert_not_called()
    uow = uow_of(store)
    assert outbox_for_queue(uow, VALIDATE_SOURCE_QUEUE) == []
    uow.mark_links_scheduled.assert_called_once_with([])
    uow.set_status.assert_called_once_with(target.id, CrawlTargetStatus.PROCESSED)


def test_finalizes_without_consulting_any_embed_state():
    """Preparation completion must not depend on chunking or embedding."""
    target = make_target(status=CrawlTargetStatus.PARSED)
    store = _store_with_document(target)

    schedule_discovered_links(crawl_target_id=str(target.id), store=store)

    uow = uow_of(store)
    # The pre-split implementation consulted chunk/embed state here to decide
    # between EMBEDDING and PROCESSED. It must not any more: that state is
    # pipeline-owned and may not exist at all when a Dataset is prepared.
    uow.document_all_chunks_embedded.assert_not_called()
    uow.set_status.assert_called_once_with(target.id, CrawlTargetStatus.PROCESSED)
    assert outbox_for_queue(uow, VALIDATE_SOURCE_QUEUE) == []


def test_frontier_events_carry_the_dataset_scope():
    target = make_target(status=CrawlTargetStatus.PARSED)
    dataset_id = str(uuid.uuid4())
    doc_id = uuid.uuid4()
    store = _store_with_document(target, doc_id=doc_id, links=[_link(doc_id)])

    schedule_discovered_links(
        crawl_target_id=str(target.id), dataset_id=dataset_id, store=store
    )

    uow = uow_of(store)
    frontier_events = outbox_for_queue(uow, VALIDATE_SOURCE_QUEUE)
    assert frontier_events[0].payload["dataset_id"] == dataset_id
    # A discovered link belongs to the Dataset, not to any pipeline chunk.
    assert frontier_events[0].payload["parent_chunk_id"] is None


def test_missing_document_still_finalizes():
    target = make_target(status=CrawlTargetStatus.PARSED)
    store = make_store(acquired=target)
    store.documents.get_by_crawl_target.return_value = None
    store.discovered_links.list_pending_by_document.return_value = []

    schedule_discovered_links(crawl_target_id=str(target.id), store=store)

    uow = uow_of(store)
    uow.set_status.assert_called_once_with(target.id, CrawlTargetStatus.PROCESSED)


# --- dataset preparation tracking ---


def test_dataset_id_emits_preparation_tracker_event():
    target = make_target(status=CrawlTargetStatus.PARSED)
    dataset_id = str(uuid.uuid4())
    store = _store_with_document(target)

    schedule_discovered_links(
        crawl_target_id=str(target.id), dataset_id=dataset_id, store=store
    )

    uow = uow_of(store)
    tracker_events = outbox_for_queue(uow, TRACK_DATASET_PREPARATION_QUEUE)
    assert len(tracker_events) == 1
    assert tracker_events[0].payload["dataset_id"] == dataset_id
    assert tracker_events[0].dedup_key == f"track_prep:{dataset_id}:{target.id}"


def test_no_dataset_id_emits_no_tracker_event():
    target = make_target(status=CrawlTargetStatus.PARSED)
    store = _store_with_document(target)

    schedule_discovered_links(crawl_target_id=str(target.id), store=store)

    uow = uow_of(store)
    assert outbox_for_queue(uow, TRACK_DATASET_PREPARATION_QUEUE) == []
