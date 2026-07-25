from __future__ import annotations

import uuid

import pytest

import backend.actors.filter_documents_actor.handler as _filter_handler
from backend.actors.filter_documents_actor import filter_documents
from backend.shared.clients.queue.queue_names import PARSE_SOURCE_QUEUE
from backend.shared.models import CrawlTargetStatus, SourceFetch
from backend.tests.actors.pipeline_helpers import (
    make_store,
    make_target,
    outbox_for_queue,
    uow_of,
)

# XML fixtures. These flat docs carry no extractable title, so the keyword
# strategy matches against the raw body text — the same path web/HTML content
# takes when extract_document_title returns "".
_RELEVANT_XML = "<doc><title>Income Regulations</title></doc>"
_NON_RELEVANT_XML = "<doc><title>General Provisions</title></doc>"

_FILTER_KEYWORDS = "income,tax"


def _fetch(
    target_id, *, raw_content_path: str = "_test/raw/content.xml"
) -> SourceFetch:
    return SourceFetch(
        crawl_target_id=target_id,
        final_url=f"file:///tmp/{target_id}.xml",
        http_status=0,
        content_type="application/xml",
        content_hash="abc",
        raw_content_path=raw_content_path,
    )


def _store_with_keywords(acquired, keywords: str, exclude_keywords: str = ""):
    """Mock store whose Dataset prep_config carries filter_documents keywords.

    Filtering is Dataset-owned preparation config now, so the settings come from
    ``datasets.get_prep_config`` rather than a pipeline run's actor_configs.
    """
    store = make_store(acquired=acquired)
    store.datasets.get_prep_config.return_value = {
        "filter_documents": {
            "enabled": True,
            "keywords": keywords,
            "exclude_keywords": exclude_keywords,
        },
    }
    return store


def test_lock_not_acquired_skips():
    store = make_store(acquired=None)

    filter_documents(crawl_target_id=str(uuid.uuid4()), store=store)

    store.source_fetches.get_by_crawl_target.assert_not_called()
    store.unit_of_work.assert_not_called()


def test_missing_source_fetch_marks_transient_and_raises():
    target = make_target(status=CrawlTargetStatus.FETCHED)
    store = make_store(acquired=target)
    store.source_fetches.get_by_crawl_target.return_value = None

    with pytest.raises(RuntimeError):
        filter_documents(crawl_target_id=str(target.id), store=store)

    assert (
        store.crawl_targets.update_status.call_args.kwargs["status"]
        == CrawlTargetStatus.FAILED_TRANSIENT
    )


def test_relevant_act_advances_to_filtered_and_enqueues_parse(monkeypatch):
    """A document matching the configured keywords is advanced to FILTERED."""
    monkeypatch.setattr(_filter_handler, "read_source_file", lambda p: _RELEVANT_XML)

    target = make_target(status=CrawlTargetStatus.FETCHED)
    dataset_id = str(uuid.uuid4())
    store = _store_with_keywords(target, _FILTER_KEYWORDS)
    store.source_fetches.get_by_crawl_target.return_value = _fetch(target.id)

    filter_documents(
        crawl_target_id=str(target.id),
        dataset_id=dataset_id,
        store=store,
    )

    uow = uow_of(store)
    uow.set_status.assert_called_once_with(target.id, CrawlTargetStatus.FILTERED)

    parse_events = outbox_for_queue(uow, PARSE_SOURCE_QUEUE)
    assert len(parse_events) == 1
    assert parse_events[0].dedup_key == f"parse:{target.id}"

    store.crawl_targets.update_status.assert_not_called()


def test_non_relevant_act_is_skipped_without_outbox(monkeypatch):
    """A document that does not match the configured keywords is marked SKIPPED."""
    monkeypatch.setattr(
        _filter_handler, "read_source_file", lambda p: _NON_RELEVANT_XML
    )

    target = make_target(status=CrawlTargetStatus.FETCHED)
    dataset_id = str(uuid.uuid4())
    store = _store_with_keywords(target, _FILTER_KEYWORDS)
    store.source_fetches.get_by_crawl_target.return_value = _fetch(target.id)

    filter_documents(
        crawl_target_id=str(target.id),
        dataset_id=dataset_id,
        store=store,
    )

    store.crawl_targets.update_status.assert_called_once_with(
        target_id=target.id,
        status=CrawlTargetStatus.SKIPPED,
        skip_reason="not_relevant",
    )
    store.unit_of_work.assert_not_called()


def test_no_keywords_is_passthrough(monkeypatch):
    """When no keywords are configured every document passes through."""
    monkeypatch.setattr(
        _filter_handler, "read_source_file", lambda p: _NON_RELEVANT_XML
    )

    target = make_target(status=CrawlTargetStatus.FETCHED)
    # No pipeline_id → cfg is None → FilterDocumentsSettings() with empty keywords.
    store = make_store(acquired=target)
    store.source_fetches.get_by_crawl_target.return_value = _fetch(target.id)

    filter_documents(crawl_target_id=str(target.id), store=store)

    # Document passed through — FILTERED via unit_of_work, not SKIPPED.
    uow = uow_of(store)
    uow.set_status.assert_called_once_with(target.id, CrawlTargetStatus.FILTERED)
    store.crawl_targets.update_status.assert_not_called()


def test_excluded_document_is_skipped(monkeypatch):
    """A document matching the exclude list is dropped even if it matches include."""
    excluded_xml = "<doc><title>Income Regulations (repealed)</title></doc>"
    monkeypatch.setattr(_filter_handler, "read_source_file", lambda p: excluded_xml)

    target = make_target(status=CrawlTargetStatus.FETCHED)
    dataset_id = str(uuid.uuid4())
    store = _store_with_keywords(target, _FILTER_KEYWORDS, exclude_keywords="repealed")
    store.source_fetches.get_by_crawl_target.return_value = _fetch(target.id)

    filter_documents(
        crawl_target_id=str(target.id),
        dataset_id=dataset_id,
        store=store,
    )

    store.crawl_targets.update_status.assert_called_once_with(
        target_id=target.id,
        status=CrawlTargetStatus.SKIPPED,
        skip_reason="not_relevant",
    )
    store.unit_of_work.assert_not_called()


def test_exclude_list_passes_non_matching_document(monkeypatch):
    """With only an exclude list, a non-matching document advances to FILTERED."""
    monkeypatch.setattr(_filter_handler, "read_source_file", lambda p: _RELEVANT_XML)

    target = make_target(status=CrawlTargetStatus.FETCHED)
    dataset_id = str(uuid.uuid4())
    store = _store_with_keywords(target, keywords="", exclude_keywords="repealed")
    store.source_fetches.get_by_crawl_target.return_value = _fetch(target.id)

    filter_documents(
        crawl_target_id=str(target.id),
        dataset_id=dataset_id,
        store=store,
    )

    uow = uow_of(store)
    uow.set_status.assert_called_once_with(target.id, CrawlTargetStatus.FILTERED)
    store.crawl_targets.update_status.assert_not_called()


def test_disabled_gate_passes_all_documents(monkeypatch):
    """When the gate is disabled every document passes regardless of keywords."""
    monkeypatch.setattr(
        _filter_handler, "read_source_file", lambda p: _NON_RELEVANT_XML
    )

    target = make_target(status=CrawlTargetStatus.FETCHED)
    dataset_id = str(uuid.uuid4())
    store = make_store(acquired=target)
    store.datasets.get_prep_config.return_value = {
        "filter_documents": {"enabled": False, "keywords": _FILTER_KEYWORDS},
    }
    store.source_fetches.get_by_crawl_target.return_value = _fetch(target.id)

    filter_documents(
        crawl_target_id=str(target.id),
        dataset_id=dataset_id,
        store=store,
    )

    uow = uow_of(store)
    uow.set_status.assert_called_once_with(target.id, CrawlTargetStatus.FILTERED)
    store.crawl_targets.update_status.assert_not_called()
