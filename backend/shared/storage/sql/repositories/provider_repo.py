from __future__ import annotations

import uuid
from typing import Optional

from sqlalchemy import and_, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from backend.shared.models import Provider
from backend.shared.storage.sql.model_to_dto import _to_provider
from backend.shared.storage.sql.models.provider import ProviderORM
from backend.shared.storage.sql.repositories.paging import simple_page

# API sort keys for the provider registry, mapped to columns.
_SORT_COLUMNS = {
    "name": ProviderORM.name,
    "providerType": ProviderORM.provider_type,
    "modelType": ProviderORM.model_type,
    "createdAt": ProviderORM.created_at,
}


class ProviderRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def create(self, provider: Provider) -> Provider:
        with Session(self.engine) as session:
            orm = ProviderORM(
                name=provider.name,
                provider_type=provider.provider_type,
                model_type=provider.model_type,
                config=dict(provider.config or {}),
            )
            session.add(orm)
            session.commit()
            session.refresh(orm)
            return _to_provider(orm)

    def get(self, provider_id: uuid.UUID) -> Optional[Provider]:
        with Session(self.engine) as session:
            orm = session.get(ProviderORM, provider_id)
            return _to_provider(orm) if orm else None

    def list_recent(self, limit: int = 100) -> list[Provider]:
        with Session(self.engine) as session:
            stmt = (
                select(ProviderORM)
                .order_by(ProviderORM.created_at.desc())
                .limit(limit)
            )
            return [_to_provider(orm) for orm in session.scalars(stmt).all()]

    def page(
        self,
        *,
        limit: int,
        offset: int,
        q: str = "",
        sort: str | None = None,
        descending: bool = True,
        model_type: str | None = None,
        provider_types: list[str] | None = None,
    ) -> tuple[list[Provider], int]:
        """One filtered, ordered page of providers with its matched total.

        ``provider_types`` restricts to an explicit set of adapter names — the
        API uses it to express "builtin" / "remote", which is a property of the
        plugin rather than of the row.
        """
        facets = []
        if model_type is not None:
            facets.append(ProviderORM.model_type == model_type)
        if provider_types is not None:
            # An empty list means "no provider type runs that way", which must
            # match nothing rather than degrade to no filter at all.
            facets.append(ProviderORM.provider_type.in_(provider_types))

        return simple_page(
            self.engine,
            ProviderORM,
            to_domain=_to_provider,
            limit=limit,
            offset=offset,
            q=q,
            sort=sort,
            descending=descending,
            sort_columns=_SORT_COLUMNS,
            tiebreaker=ProviderORM.created_at,
            search_columns=(
                ProviderORM.name,
                ProviderORM.provider_type,
                ProviderORM.model_type,
            ),
            where=and_(*facets) if facets else None,
        )

    def update(
        self, provider_id: uuid.UUID, provider: Provider
    ) -> Optional[Provider]:
        with Session(self.engine) as session:
            orm = session.get(ProviderORM, provider_id)
            if orm is None:
                return None
            orm.name = provider.name
            orm.provider_type = provider.provider_type
            orm.model_type = provider.model_type
            orm.config = dict(provider.config or {})
            session.commit()
            session.refresh(orm)
            return _to_provider(orm)

    def delete(self, provider_id: uuid.UUID) -> bool:
        with Session(self.engine) as session:
            orm = session.get(ProviderORM, provider_id)
            if orm is None:
                return False
            session.delete(orm)
            session.commit()
            return True
