"""Tests for POST /system/reset.

The queue purge talks to a real broker, so it is stubbed out here; what the
tests pin down is the contract around it — the confirmation gate, that every
store is attempted, that one store's failure neither aborts the others nor
disappears from the response, and that the artifact roots survive being emptied.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.server import dependencies
from backend.server.system import maintenance
from backend.server.system.maintenance import (
    StoreWipe,
    pipeline_queue_names,
    wipe_everything,
)
from backend.server.system.router import router


class _FakeQdrant:
    def __init__(self, collections: list[str], fail: bool = False) -> None:
        self._collections = list(collections)
        self._fail = fail
        self.deleted: list[str] = []

    def get_collections(self):
        if self._fail:
            raise RuntimeError("qdrant down")
        return SimpleNamespace(collections=[SimpleNamespace(name=name) for name in self._collections])

    def delete_collection(self, name: str) -> None:
        self.deleted.append(name)


class _FakeStore:
    """SqlStore stand-in whose engine records the SQL a wipe issues."""

    def __init__(self, tables: list[str], rows: int = 0, fail: bool = False) -> None:
        self.statements: list[str] = []
        self.engine = SimpleNamespace(begin=self._begin)
        self._tables = tables
        self._rows = rows
        self._fail = fail

    def _begin(self):
        store = self

        class _Conn:
            def __enter__(self):
                if store._fail:
                    raise RuntimeError("postgres down")
                return self

            def __exit__(self, *_):
                return False

            def execute(self, statement):
                sql = str(statement)
                store.statements.append(sql)
                if "pg_tables" in sql:
                    return [(table,) for table in store._tables]
                return SimpleNamespace(scalar_one=lambda: store._rows)

        return _Conn()


@pytest.fixture
def no_queues(monkeypatch):
    """Stub the RabbitMQ purge; a broker is not what these tests are about."""
    calls: list[StoreWipe] = []

    def _purge() -> StoreWipe:
        wipe = StoreWipe(removed=3, names=["ingest.crawl.source.fetch.v1 (3)"])
        calls.append(wipe)
        return wipe

    monkeypatch.setattr(maintenance, "_purge_queues", _purge)
    return calls


@pytest.fixture
def client(monkeypatch, no_queues, tmp_path):
    monkeypatch.setattr(maintenance.config, "DATASETS_DIR", str(tmp_path / "datasets"))
    monkeypatch.setattr(maintenance.config, "PIPELINE_RUNS_DIR", str(tmp_path / "runs"))

    store = _FakeStore(tables=["datasets", "documents"], rows=7)
    qdrant = _FakeQdrant(["BASE_docs_ollama_d1024"])

    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[dependencies.get_sql_store] = lambda: store
    app.dependency_overrides[dependencies.get_qdrant_client] = lambda: qdrant

    test_client = TestClient(app)
    test_client.store = store  # type: ignore[attr-defined]
    test_client.qdrant = qdrant  # type: ignore[attr-defined]
    return test_client


def test_refuses_an_unconfirmed_reset(client):
    resp = client.post("/system/reset", json={})
    assert resp.status_code == 400
    assert "confirm=true" in resp.json()["detail"]
    # Nothing was touched.
    assert client.store.statements == []
    assert client.qdrant.deleted == []


def test_wipes_every_store_when_confirmed(client):
    resp = client.post("/system/reset", json={"confirm": True})
    assert resp.status_code == 200, resp.text
    body = resp.json()

    assert body["errors"] == []
    # Two tables at 7 rows each, counted before the truncate.
    assert body["postgres"]["removed"] == 14
    assert body["postgres"]["names"] == ["datasets", "documents"]
    assert body["qdrant"]["removed"] == 1
    assert body["rabbitmq"]["removed"] == 3

    assert client.qdrant.deleted == ["BASE_docs_ollama_d1024"]
    truncate = [s for s in client.store.statements if s.startswith("TRUNCATE")]
    assert truncate == ['TRUNCATE TABLE "datasets", "documents" RESTART IDENTITY CASCADE']


def test_one_failing_store_does_not_stop_the_others(monkeypatch, no_queues, tmp_path):
    monkeypatch.setattr(maintenance.config, "DATASETS_DIR", str(tmp_path / "datasets"))
    monkeypatch.setattr(maintenance.config, "PIPELINE_RUNS_DIR", str(tmp_path / "runs"))

    store = _FakeStore(tables=["datasets"], fail=True)
    qdrant = _FakeQdrant(["BASE_docs_ollama_d1024"])

    report = wipe_everything(store=store, qdrant=qdrant)

    assert report.postgres.error == "postgres down"
    assert report.qdrant.removed == 1  # Qdrant still ran.
    assert report.errors == ["Postgres: postgres down"]


def test_empties_artifact_roots_but_keeps_them(monkeypatch, no_queues, tmp_path):
    datasets = tmp_path / "datasets"
    (datasets / "some-dataset" / "raw").mkdir(parents=True)
    (datasets / "some-dataset" / "raw" / "content.xml").write_text("<x/>")
    runs = tmp_path / "runs"
    runs.mkdir()
    (runs / "run.log").write_text("hi")

    monkeypatch.setattr(maintenance.config, "DATASETS_DIR", str(datasets))
    monkeypatch.setattr(maintenance.config, "PIPELINE_RUNS_DIR", str(runs))

    report = wipe_everything(store=_FakeStore(tables=[]), qdrant=None)

    assert report.files.error is None
    assert report.files.removed == 2
    assert datasets.is_dir() and list(datasets.iterdir()) == []
    assert runs.is_dir() and list(runs.iterdir()) == []


def test_purges_the_delay_and_dead_letter_queues_of_every_stage():
    names = pipeline_queue_names()
    for base in ("ingest.crawl.source.fetch.v1", "ingest.embed.chunk.generate.v1"):
        assert base in names
        assert f"{base}.DQ" in names
        assert f"{base}.XQ" in names
