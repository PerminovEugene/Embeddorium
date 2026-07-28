from __future__ import annotations

import uuid
from typing import List, Optional

from sqlalchemy import select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from backend.shared.models import Search
from backend.shared.storage.sql.model_to_dto import _to_search
from backend.shared.storage.sql.models.search import SearchORM
from backend.shared.storage.sql.repositories.paging import simple_page

# API sort keys for search history, mapped to columns.
_SORT_COLUMNS = {
    "text": SearchORM.rendered_text,
    "createdAt": SearchORM.created_at,
}


class SearchRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def create(self, search: Search) -> Search:
        """Persist a new search row and return the saved domain model."""
        with Session(self.engine) as session:
            orm = SearchORM(
                pipeline_id=search.pipeline_id,
                query_id=search.query_id,
                variable_group_id=search.variable_group_id,
                rendered_text=search.rendered_text,
                # by_alias keeps the stored JSONB in the camelCase shape the
                # config models read back; mode="json" makes it JSONB-safe.
                search_config=search.search_config.model_dump(
                    by_alias=True, mode="json"
                ),
                results=search.results,
                stages=search.stages,
            )
            session.add(orm)
            session.commit()
            session.refresh(orm)
            return _to_search(orm)

    def get(self, search_id: uuid.UUID) -> Optional[Search]:
        """Return the search with *search_id*, or ``None`` if it doesn't exist."""
        with Session(self.engine) as session:
            orm = session.get(SearchORM, search_id)
            return _to_search(orm) if orm else None

    def list_recent(self, limit: int = 100) -> List[Search]:
        """Return searches ordered newest first, up to *limit* rows."""
        with Session(self.engine) as session:
            stmt = select(SearchORM).order_by(SearchORM.created_at.desc()).limit(limit)
            return [_to_search(orm) for orm in session.scalars(stmt).all()]

    def page(
        self,
        *,
        limit: int,
        offset: int,
        q: str = "",
        sort: str | None = None,
        descending: bool = True,
    ) -> tuple[List[Search], int]:
        """One filtered, ordered page of search history with its matched total."""
        return simple_page(
            self.engine,
            SearchORM,
            to_domain=_to_search,
            limit=limit,
            offset=offset,
            q=q,
            sort=sort,
            descending=descending,
            sort_columns=_SORT_COLUMNS,
            tiebreaker=SearchORM.created_at,
            search_columns=(SearchORM.rendered_text,),
        )

    def delete(self, search_id: uuid.UUID) -> bool:
        """Delete the search with *search_id*. Returns ``True`` if a row was
        deleted."""
        with Session(self.engine) as session:
            orm = session.get(SearchORM, search_id)
            if orm is None:
                return False
            session.delete(orm)
            session.commit()
            return True
