"""Tests for the vector-space projection endpoint.

The projection is what makes a search result inspectable rather than merely
listed, so the properties that make it *honest* are what is asserted here:

* the query is laid out jointly with the chunks it is compared against,
* result chunks are never lost to the background cap, and
* a truncated background says so.
"""

from __future__ import annotations

import asyncio
import dataclasses
import uuid
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from backend.server.projection import service
from backend.server.projection.reducers import (
    REDUCERS,
    ReducerUnavailable,
    reduce_vectors,
)
from backend.server.projection.schemas import ProjectionQuery, ProjectionRequest
from backend.server.projection.service import project
from fastapi import HTTPException

_RUN_ID = uuid.uuid4()


def _make_run() -> SimpleNamespace:
    return SimpleNamespace(
        id=_RUN_ID,
        dataset={"name": "docs-dataset"},
        actor_configs={
            "vector_store": {"collection": "col-a"},
            "embed_chunks": {"provider": {"provider_type": "mock", "model": "m1"}},
        },
    )


def _vector(seed: int, width: int = 8) -> list[float]:
    return [((seed * (i + 1)) % 7) / 7.0 for i in range(width)]


def _record(index: int, document_id: str) -> dict:
    return {
        "id": str(uuid.uuid4()),
        "vector": _vector(index + 1),
        "chunk_id": str(uuid.uuid4()),
        "document_id": document_id,
        "chunk_index": index,
        "pipeline_run_id": str(_RUN_ID),
    }


def _patch(monkeypatch, *, results: list[dict], context: list[dict], total: int = 0):
    monkeypatch.setattr(service, "get_pipeline_run", lambda s, r: _make_run())

    async def _fake_embeddings(*args, **kwargs):
        return [_vector(99)]

    monkeypatch.setattr(service, "get_embeddings", _fake_embeddings)

    store = MagicMock()
    store.fetch_vectors.return_value = results
    store.scroll_vectors.return_value = context
    store.count.return_value = total or len(context)
    monkeypatch.setattr(service, "VectorStore", lambda **kwargs: store)
    return store


def _sql_store(chunk_ids: list[str], document: SimpleNamespace | None = None) -> MagicMock:
    store = MagicMock()
    store.chunks.get_many.return_value = [
        SimpleNamespace(
            id=uuid.UUID(chunk_id),
            text=f"body of {chunk_id[:4]}",
            document=document,
        )
        for chunk_id in chunk_ids
    ]
    return store


def _request(**overrides) -> ProjectionRequest:
    base = dict(
        run_id=str(_RUN_ID),
        scope="results",
        algorithm="pca",
        dimensions=2,
        queries=[ProjectionQuery(id="q1", text="how is tax computed")],
        chunk_ids=[],
        document_ids=[],
        background_limit=0,
        params={},
    )
    base.update(overrides)
    return ProjectionRequest(**base)


def test_query_and_results_are_projected_together():
    """The query must share the layout with the chunks it is compared against.

    Projecting it through a separately-fitted basis would put it somewhere
    unrelated to the points around it, which is precisely the reading the view
    invites.
    """
    doc = str(uuid.uuid4())
    results = [_record(i, doc) for i in range(4)]
    chunk_ids = [r["chunk_id"] for r in results]

    with pytest.MonkeyPatch.context() as monkeypatch:
        _patch(monkeypatch, results=results, context=[])
        response = asyncio.run(
            project(
                _sql_store(chunk_ids),
                MagicMock(),
                _request(chunk_ids=chunk_ids),
            )
        )

    kinds = [point.kind for point in response.points]
    assert kinds.count("query") == 1
    assert kinds.count("result") == 4
    assert response.meta.total == 5
    # Ranks follow the order the chunk ids were sent in, i.e. the result ranking.
    ranks = [p.rank for p in response.points if p.kind == "result"]
    assert ranks == [0, 1, 2, 3]
    # Labels are hydrated from Postgres, not from the vector payload.
    assert all(p.label for p in response.points if p.kind == "result")


def test_results_survive_a_background_cap():
    """A tight background cap must trim context, never results.

    Sampling away the very hits the user is inspecting would make the plot
    quietly wrong rather than merely incomplete.
    """
    doc = str(uuid.uuid4())
    results = [_record(i, doc) for i in range(3)]
    context = [_record(100 + i, doc) for i in range(50)]
    chunk_ids = [r["chunk_id"] for r in results]

    with pytest.MonkeyPatch.context() as monkeypatch:
        _patch(monkeypatch, results=results, context=context, total=500)
        response = asyncio.run(
            project(
                _sql_store(chunk_ids),
                MagicMock(),
                _request(scope="dataset", chunk_ids=chunk_ids, background_limit=5),
            )
        )

    assert response.meta.results == 3
    assert response.meta.context == 5
    assert response.meta.truncated is True
    assert response.meta.available == 500


def test_scroll_results_are_not_duplicated_as_context():
    """A chunk returned by both the id fetch and the scroll appears once."""
    doc = str(uuid.uuid4())
    results = [_record(i, doc) for i in range(2)]
    # The scroll legitimately re-reads the same points; they are already results.
    context = results + [_record(200, doc)]
    chunk_ids = [r["chunk_id"] for r in results]

    with pytest.MonkeyPatch.context() as monkeypatch:
        _patch(monkeypatch, results=results, context=context)
        response = asyncio.run(
            project(
                _sql_store(chunk_ids),
                MagicMock(),
                _request(scope="dataset", chunk_ids=chunk_ids, background_limit=10),
            )
        )

    ids = [p.id for p in response.points if p.kind != "query"]
    assert len(ids) == len(set(ids)) == 3


def test_dimension_mismatch_is_reported_not_crashed():
    """A query embedded at a different width than the stored vectors is a 409.

    This happens when a run's provider config changes under it; numpy would
    otherwise fail on a ragged array with nothing pointing at the cause.
    """
    doc = str(uuid.uuid4())
    results = [_record(i, doc) for i in range(3)]
    for record in results:
        record["vector"] = record["vector"][:4]
    chunk_ids = [r["chunk_id"] for r in results]

    with pytest.MonkeyPatch.context() as monkeypatch:
        _patch(monkeypatch, results=results, context=[])
        with pytest.raises(HTTPException) as excinfo:
            asyncio.run(
                project(
                    _sql_store(chunk_ids),
                    MagicMock(),
                    _request(chunk_ids=chunk_ids),
                )
            )

    assert excinfo.value.status_code == 409
    assert "dimensions" in str(excinfo.value.detail)


def test_three_dimensions_populate_z():
    doc = str(uuid.uuid4())
    results = [_record(i, doc) for i in range(6)]
    chunk_ids = [r["chunk_id"] for r in results]

    with pytest.MonkeyPatch.context() as monkeypatch:
        _patch(monkeypatch, results=results, context=[])
        response = asyncio.run(
            project(
                _sql_store(chunk_ids),
                MagicMock(),
                _request(chunk_ids=chunk_ids, dimensions=3),
            )
        )

    assert response.dimensions == 3
    assert any(point.z != 0.0 for point in response.points)


def test_pca_is_always_available_and_reports_explained_variance():
    coords, meta = reduce_vectors("pca", [_vector(i) for i in range(1, 20)], 2, {})
    assert len(coords) == 19
    assert all(len(c) == 2 for c in coords)
    assert len(meta["explainedVariance"]) == 2
    assert REDUCERS["pca"].availability() is None


def test_reducer_pads_when_there_are_fewer_dimensions_than_axes():
    """Three near-identical points still get a full coordinate triple.

    The SVD yields fewer components than requested here; without padding the
    caller would index past the end of a coordinate row.
    """
    coords, _ = reduce_vectors("pca", [[1.0, 2.0], [1.0, 2.0], [3.0, 4.0]], 3, {})
    assert all(len(c) == 3 for c in coords)


def test_documents_are_named_for_the_plot_legend():
    """Points carry their document's source URL, not just its id.

    The plot colours and legends by document; a bare UUID in that legend names
    nothing, and the label is free here because ``chunks.get_many`` already
    eager-loads the document.
    """
    document_id = uuid.uuid4()
    results = [_record(i, str(document_id)) for i in range(4)]
    chunk_ids = [r["chunk_id"] for r in results]
    document = SimpleNamespace(id=document_id, source_url="https://example.test/a")

    with pytest.MonkeyPatch.context() as monkeypatch:
        _patch(monkeypatch, results=results, context=[])
        response = asyncio.run(
            project(
                _sql_store(chunk_ids, document),
                MagicMock(),
                _request(chunk_ids=chunk_ids),
            )
        )

    labels = {p.document_label for p in response.points if p.kind == "result"}
    assert labels == {"https://example.test/a"}
    # The query belongs to no document and must not borrow one.
    query = next(p for p in response.points if p.kind == "query")
    assert query.document_label is None


def test_a_missing_document_still_plots():
    """A chunk whose document row is gone loses its label, not its point."""
    results = [_record(i, str(uuid.uuid4())) for i in range(4)]
    chunk_ids = [r["chunk_id"] for r in results]

    with pytest.MonkeyPatch.context() as monkeypatch:
        _patch(monkeypatch, results=results, context=[])
        response = asyncio.run(
            project(
                _sql_store(chunk_ids, document=None),
                MagicMock(),
                _request(chunk_ids=chunk_ids),
            )
        )

    assert len([p for p in response.points if p.kind == "result"]) == 4
    assert all(p.document_label is None for p in response.points)


@pytest.mark.parametrize("algorithm", sorted(REDUCERS))
def test_every_reducer_returns_a_full_coordinate_per_point(algorithm):
    """Whatever the algorithm, the caller gets n rows of exactly `dimensions`.

    The reducers disagree about almost everything else, so this — plus the
    declared availability — is the entire contract the service relies on.
    """
    reducer = REDUCERS[algorithm]
    if reducer.availability():
        pytest.skip(f"{algorithm} is not installed here")
    vectors = [_vector(i, width=12) for i in range(1, 41)]
    for dimensions in (2, 3):
        coords, _ = reduce_vectors(algorithm, vectors, dimensions, {})
        assert len(coords) == len(vectors)
        assert all(len(c) == dimensions for c in coords)


def test_quadratic_reducers_refuse_an_oversized_point_set():
    """MDS is capped rather than left to exhaust memory on a whole corpus.

    Surfaced as ValueError, which the service already turns into a 400 telling
    the user to lower the context cap — an answer they can act on, unlike a
    request that never returns.
    """
    reducer = REDUCERS["mds"]
    assert reducer.max_points is not None
    with pytest.raises(ValueError, match="capped"):
        reduce_vectors(
            "mds", [_vector(i) for i in range(reducer.max_points + 1)], 2, {}
        )


def test_only_pca_claims_readable_axes():
    """The plot draws numbered axes off this flag, so it has to be honest.

    PCA's axes are ordered directions in the original space; every other
    reducer here returns whatever basis its optimiser landed in, where a
    coordinate measures nothing.
    """
    metric = {r.id for r in REDUCERS.values() if r.metric_axes}
    assert metric == {"pca"}
    # And the same for auto-running: only the single-SVD one is cheap enough to
    # fire on every knob turn.
    assert {r.id for r in REDUCERS.values() if r.auto_run} == {"pca"}


def test_missing_optional_dependency_raises_reducer_unavailable(monkeypatch):
    """An algorithm whose dependency is absent fails before it does any work.

    Reducers are frozen, so the registry entry is swapped rather than mutated —
    which also keeps the test honest on a machine that *does* have umap-learn.
    """
    unavailable = dataclasses.replace(
        REDUCERS["umap"], probe=lambda: "umap-learn is not installed"
    )
    monkeypatch.setitem(REDUCERS, "umap", unavailable)
    with pytest.raises(ReducerUnavailable):
        reduce_vectors("umap", [_vector(i) for i in range(1, 20)], 2, {})
