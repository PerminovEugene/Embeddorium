"""Query-building tests for ``ChunkRepository.status_counts_for_pipeline``.

This aggregate drives the ``chunksEmbedded``/``chunksPending`` progress numbers
on a pipeline run. It previously scoped chunks by joining ``crawl_targets`` and
filtering that table's ``pipeline_id`` — but crawl targets are created during
dataset preparation, before any run exists, so their ``pipeline_id`` is always
NULL and the join matched nothing: every run reported 0 embedded / 0 pending
however far along it actually was. These tests pin the scoping to
``document_chunks.pipeline_id`` so that regression can't come back.

As in ``test_chunk_repo_bm25_scope``, we intercept the ``Session`` the
repository opens and inspect the statement it would run rather than executing
it against a real database.
"""

from __future__ import annotations

import uuid

from backend.shared.storage.sql.repositories import chunk_repo
from backend.shared.storage.sql.repositories.chunk_repo import ChunkRepository


class _CapturingSession:
    def __init__(self, rows: list | None = None) -> None:
        self.statement = None
        self._rows = rows or []

    def __enter__(self) -> "_CapturingSession":
        return self

    def __exit__(self, *exc) -> None:
        return None

    def execute(self, statement):
        self.statement = statement
        return _Result(self._rows)


class _Result:
    def __init__(self, rows: list) -> None:
        self._rows = rows

    def all(self) -> list:
        return self._rows


def _repo() -> ChunkRepository:
    # engine is never touched: our fake Session ignores it.
    return ChunkRepository(engine=object())


def test_scopes_on_document_chunks_not_crawl_targets(monkeypatch):
    pipeline_id = uuid.uuid4()
    session = _CapturingSession()
    monkeypatch.setattr(chunk_repo, "Session", lambda engine: session)

    _repo().status_counts_for_pipeline(pipeline_id)

    sql = str(session.statement)
    # Joining crawl_targets is the bug: its pipeline_id is never populated.
    assert "crawl_targets" not in sql
    assert "document_chunks.pipeline_id" in sql


def test_returns_counts_keyed_by_status(monkeypatch):
    session = _CapturingSession(rows=[("embedded", 110), ("pending", 16)])
    monkeypatch.setattr(chunk_repo, "Session", lambda engine: session)

    counts = _repo().status_counts_for_pipeline(uuid.uuid4())

    assert counts == {"embedded": 110, "pending": 16}


def test_returns_empty_dict_when_run_has_no_chunks(monkeypatch):
    session = _CapturingSession(rows=[])
    monkeypatch.setattr(chunk_repo, "Session", lambda engine: session)

    assert _repo().status_counts_for_pipeline(uuid.uuid4()) == {}
