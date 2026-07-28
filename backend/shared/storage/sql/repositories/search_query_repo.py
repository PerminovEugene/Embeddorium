from __future__ import annotations

import uuid
from typing import List, Optional

from sqlalchemy import func, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from backend.shared.models import SearchQuery
from backend.shared.storage.sql.model_to_dto import _to_search_query
from backend.shared.storage.sql.models.evaluation import EvaluationCaseORM
from backend.shared.storage.sql.models.search import SearchORM
from backend.shared.storage.sql.models.search_query import SearchQueryORM
from backend.shared.storage.sql.repositories.paging import simple_page

# API sort keys for the search-query library, mapped to columns.
_SORT_COLUMNS = {
    "text": SearchQueryORM.text,
    "label": SearchQueryORM.label,
    "createdAt": SearchQueryORM.created_at,
    "updatedAt": SearchQueryORM.updated_at,
}


class SearchQueryRepository:
    """Persistence for reusable Search Queries (table ``search_queries``)."""

    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def create(self, query: SearchQuery) -> SearchQuery:
        with Session(self.engine) as session:
            orm = SearchQueryORM(
                text=query.text,
                label=query.label,
                is_saved=query.is_saved,
            )
            session.add(orm)
            session.commit()
            session.refresh(orm)
            return _to_search_query(orm)

    def get(self, query_id: uuid.UUID) -> Optional[SearchQuery]:
        with Session(self.engine) as session:
            orm = session.get(SearchQueryORM, query_id)
            return _to_search_query(orm) if orm else None

    def get_many(self, query_ids: list[uuid.UUID]) -> list[SearchQuery]:
        """Batch load, so read paths joining many cases avoid N+1 queries."""
        if not query_ids:
            return []
        with Session(self.engine) as session:
            stmt = select(SearchQueryORM).where(SearchQueryORM.id.in_(query_ids))
            return [_to_search_query(orm) for orm in session.scalars(stmt).all()]

    def list_recent(
        self, limit: int = 100, *, saved_only: bool = False
    ) -> List[SearchQuery]:
        """Queries newest first.

        ``saved_only`` is what the query picker uses: without it the list would
        be dominated by the ad-hoc rows written by every past search launch
        (including the ones migrated from ``search_inputs``), which are history,
        not a reusable library.
        """
        with Session(self.engine) as session:
            stmt = select(SearchQueryORM)
            if saved_only:
                stmt = stmt.where(SearchQueryORM.is_saved.is_(True))
            stmt = stmt.order_by(SearchQueryORM.created_at.desc()).limit(limit)
            return [_to_search_query(orm) for orm in session.scalars(stmt).all()]

    def page(
        self,
        *,
        limit: int,
        offset: int,
        q: str = "",
        sort: str | None = None,
        descending: bool = True,
        saved_only: bool = False,
    ) -> tuple[List[SearchQuery], int]:
        """One filtered, ordered page of search queries with its matched total.

        ``saved_only`` narrows the set *before* the count, so the total reports
        reusable queries rather than the far larger history of ad-hoc launches.
        """
        return simple_page(
            self.engine,
            SearchQueryORM,
            to_domain=_to_search_query,
            limit=limit,
            offset=offset,
            q=q,
            sort=sort,
            descending=descending,
            sort_columns=_SORT_COLUMNS,
            tiebreaker=SearchQueryORM.created_at,
            search_columns=(SearchQueryORM.text, SearchQueryORM.label),
            where=SearchQueryORM.is_saved.is_(True) if saved_only else None,
        )

    def find_saved_by_text(self, text: str) -> Optional[SearchQuery]:
        """An existing *saved* query with exactly this text, if any.

        Lets the inline "create while searching" path reuse a query the user
        already saved instead of quietly creating a near-duplicate.
        """
        with Session(self.engine) as session:
            stmt = (
                select(SearchQueryORM)
                .where(SearchQueryORM.text == text)
                .where(SearchQueryORM.is_saved.is_(True))
                .order_by(SearchQueryORM.created_at.asc())
                .limit(1)
            )
            orm = session.scalars(stmt).first()
            return _to_search_query(orm) if orm else None

    def update(self, query_id: uuid.UUID, query: SearchQuery) -> Optional[SearchQuery]:
        """Update a query's text/label.

        Editing the text does **not** touch history: every ``searches`` row
        carries its own immutable ``rendered_text`` snapshot of what was actually
        executed, so past results keep describing the search that really ran.
        """
        with Session(self.engine) as session:
            orm = session.get(SearchQueryORM, query_id)
            if orm is None:
                return None
            orm.text = query.text
            orm.label = query.label
            orm.is_saved = query.is_saved
            orm.updated_at = func.now()
            session.commit()
            session.refresh(orm)
            return _to_search_query(orm)

    def reference_counts(self, query_id: uuid.UUID) -> tuple[int, int]:
        """``(evaluation_case_count, search_execution_count)`` for this query.

        The delete guard reads both, but treats them very differently: cases
        block deletion (a case without its query is meaningless), executions do
        not (they keep their text snapshot and stay inspectable).
        """
        with Session(self.engine) as session:
            cases = session.execute(
                select(func.count(EvaluationCaseORM.id)).where(
                    EvaluationCaseORM.query_id == query_id
                )
            ).scalar_one()
            searches = session.execute(
                select(func.count(SearchORM.id)).where(SearchORM.query_id == query_id)
            ).scalar_one()
            return int(cases), int(searches)

    def delete(self, query_id: uuid.UUID) -> bool:
        """Delete a query. Returns False when it does not exist.

        Callers must check ``reference_counts`` first — the database's
        ON DELETE RESTRICT from ``evaluation_cases`` is the backstop, not the
        user-facing check.
        """
        with Session(self.engine) as session:
            orm = session.get(SearchQueryORM, query_id)
            if orm is None:
                return False
            session.delete(orm)
            session.commit()
            return True
