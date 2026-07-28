from __future__ import annotations

import uuid
from typing import List, Optional

from sqlalchemy import func, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from backend.shared.models import VariableGroup
from backend.shared.storage.sql.model_to_dto import _to_variable_group
from backend.shared.storage.sql.models.variable_group import VariableGroupORM
from backend.shared.storage.sql.repositories.paging import simple_page

# API sort keys for the variable-group library, mapped to columns.
_SORT_COLUMNS = {
    "name": VariableGroupORM.name,
    "createdAt": VariableGroupORM.created_at,
    "updatedAt": VariableGroupORM.updated_at,
}


class VariableGroupRepository:
    """Persistence for reusable variable groups (table ``variable_groups``)."""

    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def create(self, group: VariableGroup) -> VariableGroup:
        with Session(self.engine) as session:
            orm = VariableGroupORM(name=group.name, values=list(group.values))
            session.add(orm)
            session.commit()
            session.refresh(orm)
            return _to_variable_group(orm)

    def get(self, group_id: uuid.UUID) -> Optional[VariableGroup]:
        with Session(self.engine) as session:
            orm = session.get(VariableGroupORM, group_id)
            return _to_variable_group(orm) if orm else None

    def get_many(self, group_ids: List[uuid.UUID]) -> List[VariableGroup]:
        """Groups for the given ids, in unspecified order.

        Ids with no row are simply absent from the result — history joins group
        names onto executions whose group may since have been deleted, and that
        must degrade to "no name", not to an error.
        """
        if not group_ids:
            return []
        with Session(self.engine) as session:
            stmt = select(VariableGroupORM).where(VariableGroupORM.id.in_(group_ids))
            return [_to_variable_group(orm) for orm in session.scalars(stmt).all()]

    def list_recent(self, limit: int = 100) -> List[VariableGroup]:
        """Groups newest first, up to *limit* rows."""
        with Session(self.engine) as session:
            stmt = (
                select(VariableGroupORM)
                .order_by(VariableGroupORM.created_at.desc())
                .limit(limit)
            )
            return [_to_variable_group(orm) for orm in session.scalars(stmt).all()]

    def page(
        self,
        *,
        limit: int,
        offset: int,
        q: str = "",
        sort: str | None = None,
        descending: bool = True,
    ) -> tuple[List[VariableGroup], int]:
        """One filtered, ordered page of variable groups with its matched total."""
        return simple_page(
            self.engine,
            VariableGroupORM,
            to_domain=_to_variable_group,
            limit=limit,
            offset=offset,
            q=q,
            sort=sort,
            descending=descending,
            sort_columns=_SORT_COLUMNS,
            tiebreaker=VariableGroupORM.created_at,
            search_columns=(VariableGroupORM.name,),
        )

    def update(
        self, group_id: uuid.UUID, group: VariableGroup
    ) -> Optional[VariableGroup]:
        with Session(self.engine) as session:
            orm = session.get(VariableGroupORM, group_id)
            if orm is None:
                return None
            orm.name = group.name
            orm.values = list(group.values)
            orm.updated_at = func.now()
            session.commit()
            session.refresh(orm)
            return _to_variable_group(orm)

    def delete(self, group_id: uuid.UUID) -> bool:
        """Delete a group. Returns ``False`` when it does not exist."""
        with Session(self.engine) as session:
            orm = session.get(VariableGroupORM, group_id)
            if orm is None:
                return False
            session.delete(orm)
            session.commit()
            return True
