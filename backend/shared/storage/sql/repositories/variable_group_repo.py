from __future__ import annotations

import uuid
from typing import List, Optional

from sqlalchemy import cast, func, select
from sqlalchemy.dialects.postgresql import JSONB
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

    def find_by_values(self, values: List[str]) -> Optional[VariableGroup]:
        """An existing group holding exactly these values, in this order.

        Lets the search path add an ad-hoc group to the library without creating
        a near-duplicate every time the same search is re-run. Order matters:
        the values are positional, so ["good", "bad"] is a different group from
        ["bad", "good"].
        """
        with Session(self.engine) as session:
            stmt = (
                select(VariableGroupORM)
                # Compared as JSONB rather than element-wise so the match is one
                # predicate the database can answer directly. The cast is on the
                # *list*, not on a JSON string of it: casting a pre-serialised
                # string binds it as a JSON scalar and quietly matches nothing.
                .where(VariableGroupORM.values == cast(list(values), JSONB))
                .order_by(VariableGroupORM.created_at.asc())
                .limit(1)
            )
            orm = session.scalars(stmt).first()
            return _to_variable_group(orm) if orm else None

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
