"""Tests that ``search_db`` captures, returns and persists a per-stage snapshot.

The stage snapshot is what lets the Search Lab compare retrieval vs fusion vs
reranking, so it must be present both in the ``/search`` response and on the
persisted ``searches`` row.
"""

from __future__ import annotations

import asyncio
import uuid
from types import SimpleNamespace
from unittest.mock import MagicMock

from backend.server.search import service
from backend.server.search.schemas import SearchRequest
from backend.server.search.service import search_db
from backend.shared.models import SearchQuery
from backend.shared.storage.sql.model_to_dto import _to_search

_RUN_ID = uuid.uuid4()
_CHUNK_ID = uuid.uuid4()
_DOC_ID = uuid.uuid4()


def _make_run() -> SimpleNamespace:
    return SimpleNamespace(
        id=_RUN_ID,
        dataset={"name": "docs-dataset"},
        actor_configs={
            "vector_store": {"collection": "col-a"},
            "embed_chunks": {"provider": {"provider_type": "mock", "model": "m1"}},
        },
    )


def _make_chunk() -> SimpleNamespace:
    return SimpleNamespace(
        id=_CHUNK_ID,
        document_id=_DOC_ID,
        chunk_index=3,
        text="chunk body",
        document=SimpleNamespace(source_url="http://example/doc"),
    )


def _make_store() -> MagicMock:
    store = MagicMock()
    store.chunks.get_many.return_value = [_make_chunk()]
    store.chunks.search_bm25.return_value = [(_make_chunk(), -1.5)]
    store.search_queries.create.return_value = SearchQuery(id=uuid.uuid4(), text="q")
    return store


def _patch_common(monkeypatch, dense_hits):
    monkeypatch.setattr(service, "get_pipeline_run", lambda s, r: _make_run())

    async def _fake_embeddings(*args, **kwargs):
        return [[0.1, 0.2]]

    monkeypatch.setattr(service, "get_embeddings", _fake_embeddings)
    fake_store = MagicMock()
    fake_store.search.return_value = dense_hits
    monkeypatch.setattr(service, "VectorStore", lambda **kwargs: fake_store)
    return fake_store


def _hybrid_request() -> SearchRequest:
    return SearchRequest(
        configuration={
            "runId": str(_RUN_ID),
            "retrieval": {
                "mode": "hybrid",
                "vector": {"candidateLimit": 10},
                "keyword": {"candidateLimit": 10},
            },
            "fusion": {"strategy": "rrf", "candidateLimit": 10},
            "output": {"resultLimit": 5},
        },
        source={"inputs": [{"id": "q1", "text": "hello"}]},
    )


_DENSE_HITS = [
    {
        "score": 0.9,
        "chunk_id": str(_CHUNK_ID),
        "document_id": str(_DOC_ID),
        "chunk_index": 3,
    }
]


def test_response_includes_stage_snapshot(monkeypatch):
    store = _make_store()
    _patch_common(monkeypatch, dense_hits=_DENSE_HITS)

    result = asyncio.run(search_db(store, MagicMock(), _hybrid_request()))

    stages = result["stages"]["q1"]
    assert stages["mode"] == "hybrid"
    # Both retrievers captured.
    assert "vector" in stages["retrieval"]
    assert "keyword" in stages["retrieval"]
    # Fusion stage recorded with its strategy and a fused pool.
    assert stages["fusion"]["strategy"] == "rrf"
    assert isinstance(stages["fusion"]["results"], list)
    # No reranking stage when reranking is disabled.
    assert "reranking" not in stages
    assert isinstance(stages["final"], list)
    # Meta carries per-stage latency and counts.
    assert "latencyMs" in stages["meta"]
    assert stages["meta"]["counts"]["final"] == len(stages["final"])


def test_persisted_row_carries_stages(monkeypatch):
    store = _make_store()
    _patch_common(monkeypatch, dense_hits=_DENSE_HITS)

    asyncio.run(search_db(store, MagicMock(), _hybrid_request()))

    saved = store.searches.create.call_args.args[0]
    assert saved.stages["mode"] == "hybrid"
    assert "fusion" in saved.stages


def test_to_search_maps_stages_column():
    orm = SimpleNamespace(
        id=uuid.uuid4(),
        pipeline_id=_RUN_ID,
        query_id=None,
        variable_group_id=None,
        rendered_text="q",
        search_config={"search_method": "hybrid"},
        results=[{"score": 1.0}],
        stages={"mode": "hybrid", "final": [{"score": 1.0}]},
        created_at=None,
    )
    dto = _to_search(orm)
    assert dto.stages == {"mode": "hybrid", "final": [{"score": 1.0}]}


def test_legacy_orm_missing_stages_defaults_empty():
    orm = SimpleNamespace(
        id=uuid.uuid4(),
        pipeline_id=_RUN_ID,
        query_id=None,
        variable_group_id=None,
        rendered_text="q",
        search_config={},
        results=[],
        stages=None,
        created_at=None,
    )
    dto = _to_search(orm)
    assert dto.stages == {}
