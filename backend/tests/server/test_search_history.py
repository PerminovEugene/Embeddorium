"""Tests for the ``/searches`` history endpoints.

Uses FastAPI's TestClient against the real router (no live DB): the shared
``SqlStore`` is supplied via a ``get_sql_store`` dependency override so every
handler receives a MagicMock store.
"""

from __future__ import annotations

import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from unittest.mock import MagicMock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.server.dependencies import get_sql_store
from backend.server.search.router import router
from backend.shared.models import PipelineRun, Search, SearchQuery

_app = FastAPI()
_app.include_router(router)
client = TestClient(_app)


@contextmanager
def _override_store(store: MagicMock):
    """Inject *store* as the shared ``SqlStore`` for the duration of a request."""
    _app.dependency_overrides[get_sql_store] = lambda: store
    try:
        yield
    finally:
        _app.dependency_overrides.pop(get_sql_store, None)


_SEARCH_ID = uuid.uuid4()
_RUN_ID = uuid.uuid4()
_QUERY_ID = uuid.uuid4()


def _make_run() -> PipelineRun:
    return PipelineRun(
        id=_RUN_ID,
        name="run-a",
        dataset={"name": "docs-dataset", "source_type": "web"},
        actor_configs={},
        status="completed",
    )


def _make_search(results: list[dict] | None = None) -> Search:
    return Search(
        id=_SEARCH_ID,
        pipeline_id=_RUN_ID,
        query_id=_QUERY_ID,
        # History reads this immutable snapshot, never the live query's text.
        rendered_text="my query",
        search_config={"top_n": 5, "search_method": "embedding"},
        results=results if results is not None else [{"chunkId": "c1", "score": 0.9}],
        created_at=datetime(2026, 7, 1, 12, 0, tzinfo=timezone.utc),
    )


def _mock_store(search: Search | None) -> MagicMock:
    store = MagicMock()
    store.searches.page.return_value = ([search], 1) if search else ([], 0)
    store.searches.get.return_value = search
    # Only the label is joined from the live query; the text comes from the
    # execution's own snapshot.
    store.search_queries.get_many.return_value = [
        SearchQuery(id=_QUERY_ID, text="edited later", label="my label")
    ]
    store.pipeline_runs.get.return_value = _make_run()
    return store


def test_list_searches_joins_run_and_input_info():
    """GET /searches returns camelCase summaries with run name, dataset name
    and input text joined in, and counts results without inlining them."""
    with _override_store(_mock_store(_make_search())):
        res = client.get("/searches")

    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 1
    [item] = body["items"]
    assert item["id"] == str(_SEARCH_ID)
    assert item["pipelineId"] == str(_RUN_ID)
    assert item["runName"] == "run-a"
    assert item["datasetName"] == "docs-dataset"
    assert item["renderedText"] == "my query"
    assert item["topK"] == 5
    # Derived from the migrated stage config, so the legacy "embedding" alias is
    # reported under the one vocabulary the pipeline actually uses.
    assert item["searchMethod"] == "vector"
    assert item["resultCount"] == 1
    assert "results" not in item


def test_get_search_returns_stored_results_in_order():
    """GET /searches/{id} includes the stored hits verbatim, preserving the
    persisted (score-sorted) order so index == rank."""
    hits = [{"chunkId": "c1", "score": 0.9}, {"chunkId": "c2", "score": 0.5}]
    with _override_store(_mock_store(_make_search(results=hits))):
        res = client.get(f"/searches/{_SEARCH_ID}")

    assert res.status_code == 200
    body = res.json()
    assert body["results"] == hits
    assert body["resultCount"] == 2


def test_get_unknown_search_returns_404():
    """GET /searches/{id} 404s when the id has no persisted search."""
    with _override_store(_mock_store(None)):
        res = client.get(f"/searches/{uuid.uuid4()}")

    assert res.status_code == 404


def test_delete_search_removes_execution():
    """DELETE /searches/{id} deletes the execution and reports success."""
    store = _mock_store(_make_search())
    store.searches.delete.return_value = True
    with _override_store(store):
        res = client.delete(f"/searches/{_SEARCH_ID}")

    assert res.status_code == 200
    assert res.json() == {"status": "deleted"}
    store.searches.delete.assert_called_once_with(_SEARCH_ID)


def test_delete_unknown_search_returns_404():
    """DELETE /searches/{id} 404s when nothing was deleted."""
    store = _mock_store(None)
    store.searches.delete.return_value = False
    with _override_store(store):
        res = client.delete(f"/searches/{uuid.uuid4()}")

    assert res.status_code == 404


def test_summary_carries_the_full_stage_config_for_reuse():
    """A summary exposes the whole pipeline config, not just its two headline
    fields.

    ``topK``/``searchMethod`` describe a search; they cannot *reproduce* one —
    neither can express fusion, reranking or per-retriever candidate limits. The
    Evaluation runs page starts a benchmark from a search already tuned in the
    Search Lab, so the config has to round-trip in the shape ``/search`` accepts.
    """
    with _override_store(_mock_store(_make_search())):
        res = client.get("/searches")

    [item] = res.json()["items"]
    config = item["searchConfig"]
    # Migrated from the legacy row on read, under the wire aliases a request
    # uses — so this value can be posted straight back without translation.
    assert config["retrieval"]["mode"] == "vector"
    assert config["retrieval"]["vector"] == {"candidateLimit": 5}
    assert config["output"] == {"resultLimit": 5}
    assert config["reranking"]["enabled"] is False
