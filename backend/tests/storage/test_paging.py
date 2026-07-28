"""Query-building tests for the shared repository paging helpers.

As in ``test_chunk_repo_status_counts``, these inspect the statement a
repository would run rather than executing it, so they pin the SQL contract
without needing a database.

The behaviour under test is what keeps a paginated reader honest: the count
matches the filter, ordering is deterministic, and a user's search text is
matched literally instead of being interpreted as a LIKE pattern.
"""

from __future__ import annotations

import uuid

from sqlalchemy import select

from backend.shared.models import PreparationOutcome

# Imported for its side effect: SqlStore pulls in every repository, and thus
# every ORM class. Without it SQLAlchemy configures mappers against a partial
# registry and the relationships fail to resolve.
from backend.shared.storage.sql.sql_store import SqlStore  # noqa: F401
from backend.shared.storage.sql.models.crawl_target import CrawlTargetORM
from backend.shared.storage.sql.repositories import crawl_target_repo
from backend.shared.storage.sql.repositories.crawl_target_repo import CrawlTargetRepository
from backend.shared.storage.sql.repositories.paging import (
    apply_order,
    count_rows,
    text_filter,
)


class _CapturingSession:
    """Records the statements a repository runs and returns canned results."""

    def __init__(self, rows: list | None = None, scalar: int = 0) -> None:
        self.statements: list = []
        self._rows = rows or []
        self._scalar = scalar

    def __enter__(self) -> "_CapturingSession":
        return self

    def __exit__(self, *exc) -> None:
        return None

    def scalars(self, statement):
        self.statements.append(statement)
        return _Result(self._rows)

    def scalar(self, statement):
        self.statements.append(statement)
        return self._scalar

    def execute(self, statement):
        self.statements.append(statement)
        return _Result(self._rows)


class _Result:
    def __init__(self, rows: list) -> None:
        self._rows = rows

    def all(self) -> list:
        return self._rows


def _repo() -> CrawlTargetRepository:
    return CrawlTargetRepository(engine=object())


# --- text_filter ------------------------------------------------------------


def test_text_filter_is_none_for_an_empty_needle():
    """So callers can apply it unconditionally without branching."""
    assert text_filter("", CrawlTargetORM.original_url) is None
    assert text_filter("   ", CrawlTargetORM.original_url) is None


def test_text_filter_escapes_like_wildcards():
    """A user searching "a_b" means a literal underscore, not "any character"."""
    clause = text_filter("a_b%c", CrawlTargetORM.original_url)
    params = clause.compile().params
    [pattern] = [v for v in params.values() if isinstance(v, str)]
    assert pattern == r"%a\_b\%c%"


def test_text_filter_matches_any_of_the_given_columns():
    sql = str(text_filter("x", CrawlTargetORM.original_url, CrawlTargetORM.error))
    assert "original_url" in sql and "error" in sql
    assert " OR " in sql


# --- ordering ---------------------------------------------------------------


def test_order_appends_a_tiebreaker_so_pages_do_not_repeat_rows():
    """Ordering only by a low-cardinality column lets rows shuffle between pages."""
    stmt = apply_order(
        select(CrawlTargetORM),
        columns={"status": CrawlTargetORM.status},
        sort="status",
        descending=False,
        tiebreaker=CrawlTargetORM.created_at,
    )
    order = str(stmt).split("ORDER BY")[1]
    assert "status" in order
    assert "created_at" in order


def test_order_does_not_duplicate_the_tiebreaker_when_sorting_by_it():
    stmt = apply_order(
        select(CrawlTargetORM),
        columns={"createdAt": CrawlTargetORM.created_at},
        sort="createdAt",
        descending=True,
        tiebreaker=CrawlTargetORM.created_at,
    )
    assert str(stmt).split("ORDER BY")[1].count("created_at") == 1


def test_unknown_sort_key_still_yields_a_stable_order():
    """A wiring bug degrades to a deterministic order rather than raising."""
    stmt = apply_order(
        select(CrawlTargetORM),
        columns={"status": CrawlTargetORM.status},
        sort="not-a-column",
        descending=False,
        tiebreaker=CrawlTargetORM.created_at,
    )
    order = str(stmt).split("ORDER BY")[1]
    assert "created_at" in order
    assert "status" not in order


def test_nulls_sort_last_in_both_directions():
    """Flipping direction must not greet the reader with a screen of blanks."""
    for descending in (True, False):
        stmt = apply_order(
            select(CrawlTargetORM),
            columns={"processedAt": CrawlTargetORM.processed_at},
            sort="processedAt",
            descending=descending,
            tiebreaker=CrawlTargetORM.created_at,
        )
        assert "NULLS LAST" in str(stmt).split("ORDER BY")[1]


# --- counting ---------------------------------------------------------------


def test_count_ignores_ordering_and_window_but_keeps_the_filter():
    stmt = (
        select(CrawlTargetORM)
        .where(CrawlTargetORM.depth == 2)
        .order_by(CrawlTargetORM.created_at)
        .limit(10)
        .offset(20)
    )
    session = _CapturingSession(scalar=7)

    assert count_rows(session, stmt) == 7

    sql = str(session.statements[0])
    assert "count(" in sql
    assert "depth" in sql
    assert "ORDER BY" not in sql
    assert "LIMIT" not in sql and "OFFSET" not in sql


# --- preparation outcome ----------------------------------------------------


def test_outcome_filter_becomes_sql_not_a_python_scan(monkeypatch):
    session = _CapturingSession()
    monkeypatch.setattr(crawl_target_repo, "Session", lambda engine: session)

    _repo().page_by_dataset(
        uuid.uuid4(),
        limit=50,
        offset=0,
        outcome=PreparationOutcome.FILTERED_OUT,
    )

    sql = " ".join(str(s) for s in session.statements)
    assert "skip_reason" in sql
    assert "CASE WHEN" in sql


def test_prepared_outcome_is_decided_by_an_existing_document(monkeypatch):
    """"Prepared" means a canonical document exists, not a particular status."""
    session = _CapturingSession()
    monkeypatch.setattr(crawl_target_repo, "Session", lambda engine: session)

    _repo().page_by_dataset(uuid.uuid4(), limit=50, offset=0, outcome=PreparationOutcome.PREPARED)

    sql = " ".join(str(s) for s in session.statements)
    assert "EXISTS" in sql
    assert "documents.crawl_target_id" in sql


def test_page_returns_the_matched_total_alongside_the_rows(monkeypatch):
    session = _CapturingSession(rows=[], scalar=137)
    monkeypatch.setattr(crawl_target_repo, "Session", lambda engine: session)

    rows, total = _repo().page_by_dataset(uuid.uuid4(), limit=50, offset=0)

    assert rows == []
    # The count comes from the filtered statement, not from len(rows).
    assert total == 137


def test_outcome_tally_seeds_every_outcome_at_zero(monkeypatch):
    """Badges must render "0 failed" rather than disappearing."""
    session = _CapturingSession(rows=[("prepared", 4)])
    monkeypatch.setattr(crawl_target_repo, "Session", lambda engine: session)

    counts = _repo().count_outcomes_by_dataset(uuid.uuid4())

    assert counts[PreparationOutcome.PREPARED] == 4
    assert set(counts) == set(PreparationOutcome)
    assert counts[PreparationOutcome.FAILED] == 0


def test_outcome_tally_applies_the_text_filter(monkeypatch):
    """The tally must describe the same set the page is drawn from."""
    session = _CapturingSession(rows=[])
    monkeypatch.setattr(crawl_target_repo, "Session", lambda engine: session)

    _repo().count_outcomes_by_dataset(uuid.uuid4(), q="example.com")

    assert "original_url" in str(session.statements[0])
