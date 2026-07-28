"""Dataset preparation-result and source-artifact read endpoints."""

from __future__ import annotations

import os
import uuid
from contextlib import contextmanager
from unittest.mock import MagicMock, patch

os.environ.setdefault("POSTGRES_USER", "test")
os.environ.setdefault("POSTGRES_PASSWORD", "test")
os.environ.setdefault("POSTGRES_DB", "test")
os.environ.setdefault("RABBITMQ_USER", "test")
os.environ.setdefault("RABBITMQ_PASSWORD", "test")

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from backend.server.datasets.documents import router  # noqa: E402
from backend.server.dependencies import get_sql_store  # noqa: E402
from backend.shared.models import (  # noqa: E402
    CrawlTarget,
    CrawlTargetStatus,
    Document,
    PreparationOutcome,
    SourceFetch,
    WebDataset,
)

_app = FastAPI()
_app.include_router(router)
client = TestClient(_app)

_DATASET_ID = uuid.uuid4()
_PREPARED_TARGET_ID = uuid.uuid4()
_FILTERED_TARGET_ID = uuid.uuid4()
_DOCUMENT_ID = uuid.uuid4()


def _dataset() -> WebDataset:
    return WebDataset(
        id=_DATASET_ID,
        name="sources",
        url="https://example.com",
    )


def _prepared_target() -> CrawlTarget:
    return CrawlTarget(
        id=_PREPARED_TARGET_ID,
        dataset_id=_DATASET_ID,
        original_url="https://example.com/prepared",
        normalized_url="https://example.com/prepared",
        status=CrawlTargetStatus.PROCESSED,
        document_id=_DOCUMENT_ID,
    )


def _filtered_target() -> CrawlTarget:
    return CrawlTarget(
        id=_FILTERED_TARGET_ID,
        dataset_id=_DATASET_ID,
        original_url="/input/filtered.xml",
        normalized_url="file:///input/filtered.xml",
        status=CrawlTargetStatus.SKIPPED,
        skip_reason="not_relevant",
    )


def _fetch(target_id: uuid.UUID, path: str) -> SourceFetch:
    return SourceFetch(
        crawl_target_id=target_id,
        final_url="https://example.com/final",
        http_status=200,
        content_type="text/html",
        content_hash="raw-hash",
        raw_content_path=path,
    )


def _document() -> Document:
    return Document(
        id=_DOCUMENT_ID,
        dataset_id=_DATASET_ID,
        crawl_target_id=_PREPARED_TARGET_ID,
        source_url="https://example.com/prepared",
        text_path=f"{_DATASET_ID}/parsed/{_PREPARED_TARGET_ID}/content.txt",
    )


def _store() -> MagicMock:
    store = MagicMock()
    store.datasets.get.return_value = _dataset()
    targets = [_prepared_target(), _filtered_target()]
    store.crawl_targets.page_by_dataset.return_value = (targets, len(targets))
    store.crawl_targets.count_outcomes_by_dataset.return_value = {
        PreparationOutcome.PREPARED: 1,
        PreparationOutcome.FILTERED_OUT: 1,
        PreparationOutcome.SKIPPED: 0,
        PreparationOutcome.FAILED: 0,
        PreparationOutcome.IN_PROGRESS: 0,
    }
    store.crawl_targets.get.side_effect = lambda target_id: next(
        (target for target in targets if target.id == target_id), None
    )

    fetches = {
        _PREPARED_TARGET_ID: _fetch(
            _PREPARED_TARGET_ID,
            f"{_DATASET_ID}/raw/{_PREPARED_TARGET_ID}/content.html",
        ),
        _FILTERED_TARGET_ID: _fetch(
            _FILTERED_TARGET_ID,
            f"{_DATASET_ID}/raw/{_FILTERED_TARGET_ID}/content.xml",
        ),
    }
    store.source_fetches.get_by_crawl_target.side_effect = fetches.get
    store.source_fetches.list_by_crawl_targets.return_value = fetches
    store.documents.get.side_effect = lambda document_id: _document() if document_id == _DOCUMENT_ID else None
    store.documents.get_by_crawl_target.return_value = None
    store.documents.list_by_crawl_targets.return_value = {_PREPARED_TARGET_ID: _document()}
    return store


@contextmanager
def _override(store: MagicMock):
    _app.dependency_overrides[get_sql_store] = lambda: store
    try:
        yield
    finally:
        _app.dependency_overrides.clear()


def test_lists_prepared_and_filtered_sources_with_artifact_paths() -> None:
    store = _store()

    with _override(store):
        response = client.get(f"/datasets/{_DATASET_ID}/source-artifacts")

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["total"] == 2
    prepared, filtered = body["items"]
    assert prepared["outcome"] == "prepared"
    assert prepared["rawArtifact"]["path"].endswith("content.html")
    assert prepared["parsedArtifact"]["path"].endswith("content.txt")
    assert prepared["parsedArtifact"]["resolvedPath"].endswith("content.txt")
    assert filtered["outcome"] == "filtered_out"
    assert filtered["detail"] == "not_relevant"
    assert filtered["rawArtifact"]["path"].endswith("content.xml")
    assert filtered["parsedArtifact"] is None
    store.source_fetches.list_by_crawl_targets.assert_called_once()
    store.documents.list_by_crawl_targets.assert_called_once()
    # The tally describes the whole Dataset, so it must not be derived from the
    # rows on this page.
    assert body["outcomeCounts"] == {
        "prepared": 1,
        "filtered_out": 1,
        "skipped": 0,
        "failed": 0,
        "in_progress": 0,
    }


def test_outcome_filter_is_pushed_down_to_the_repository() -> None:
    """Filtering must reach SQL: paging a locally filtered list drops matches."""
    store = _store()

    with _override(store):
        response = client.get(
            f"/datasets/{_DATASET_ID}/source-artifacts?outcome=failed&q=example&limit=25&offset=50"
        )

    assert response.status_code == 200, response.text
    store.crawl_targets.page_by_dataset.assert_called_once_with(
        _DATASET_ID,
        limit=25,
        offset=50,
        q="example",
        sort="createdAt",
        descending=False,
        outcome=PreparationOutcome.FAILED,
    )


def test_unknown_outcome_is_rejected() -> None:
    store = _store()

    with _override(store):
        response = client.get(f"/datasets/{_DATASET_ID}/source-artifacts?outcome=nonsense")

    assert response.status_code == 422


def test_reads_raw_and_parsed_text_from_the_same_source() -> None:
    store = _store()
    url = f"/datasets/{_DATASET_ID}/source-artifacts/{_PREPARED_TARGET_ID}/content"

    with _override(store):
        with (
            patch(
                "backend.server.datasets.documents.read_source_file",
                return_value="<html>raw</html>",
            ),
            patch(
                "backend.server.datasets.documents.read_document_text",
                return_value="Parsed canonical text",
            ),
        ):
            raw = client.get(url, params={"kind": "raw"})
            parsed = client.get(url, params={"kind": "parsed"})

    assert raw.status_code == 200, raw.text
    assert raw.json()["content"] == "<html>raw</html>"
    assert raw.json()["kind"] == "raw"
    assert parsed.status_code == 200, parsed.text
    assert parsed.json()["content"] == "Parsed canonical text"
    assert parsed.json()["kind"] == "parsed"


def test_source_artifact_read_is_scoped_to_its_dataset() -> None:
    store = _store()
    other_dataset_id = uuid.uuid4()

    with _override(store):
        response = client.get(
            (f"/datasets/{other_dataset_id}/source-artifacts/{_PREPARED_TARGET_ID}/content"),
            params={"kind": "raw"},
        )

    assert response.status_code == 404
