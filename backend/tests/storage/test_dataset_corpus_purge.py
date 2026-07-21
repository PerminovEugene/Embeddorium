"""``DatasetRepository.purge_prepared_corpus`` scoping.

The purge is the destructive half of re-preparing a Dataset, so what matters is
not that it deletes but that it deletes *only* the named Dataset's rows. Rather
than stand up Postgres, the ``Session`` the repository opens is intercepted and
the DELETE statements it would run are compiled and inspected — enough to prove
both statements carry a bound ``dataset_id`` predicate, and that an accidental
unfiltered ``DELETE FROM documents`` could never pass.
"""

from __future__ import annotations

import uuid

from backend.shared.storage.sql.repositories import dataset_repo
from backend.shared.storage.sql.repositories.dataset_repo import DatasetRepository


class _CapturingResult:
    def __init__(self, rowcount: int) -> None:
        self.rowcount = rowcount


class _CapturingSession:
    """Stands in for a ``Session``, recording every statement it executes."""

    def __init__(self) -> None:
        self.statements: list = []
        self.committed = False

    def __enter__(self) -> "_CapturingSession":
        return self

    def __exit__(self, *exc) -> None:
        return None

    def execute(self, statement):
        self.statements.append(statement)
        return _CapturingResult(len(self.statements))

    def commit(self) -> None:
        self.committed = True


def _run_purge(dataset_id: uuid.UUID, monkeypatch) -> _CapturingSession:
    session = _CapturingSession()
    monkeypatch.setattr(dataset_repo, "Session", lambda engine: session)
    counts = DatasetRepository(engine=object()).purge_prepared_corpus(dataset_id)

    # rowcounts come back from the fake in execution order (1, then 2).
    assert counts.documents == 1
    assert counts.crawl_targets == 2
    assert counts.vector_points == 0
    return session


def test_purge_deletes_documents_then_crawl_targets_in_one_transaction(
    monkeypatch,
) -> None:
    session = _run_purge(uuid.uuid4(), monkeypatch)

    tables = [stmt.compile().statement.table.name for stmt in session.statements]
    # Documents first, so crawl_targets' ON DELETE SET NULL back-references are
    # cleared before those rows go; one commit, so a failure cannot leave
    # targets whose documents are already gone.
    assert tables == ["documents", "crawl_targets"]
    assert session.committed


def test_purge_is_scoped_to_one_dataset_and_binds_its_id(monkeypatch) -> None:
    dataset_id = uuid.uuid4()
    session = _run_purge(dataset_id, monkeypatch)

    for statement in session.statements:
        compiled = statement.compile()
        assert "dataset_id = " in str(compiled)
        # Bound, never interpolated — and always this dataset.
        assert dataset_id in compiled.params.values()
