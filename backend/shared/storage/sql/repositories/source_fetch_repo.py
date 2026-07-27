import uuid
from typing import Optional

from sqlalchemy import select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from backend.shared.models import SourceFetch
from backend.shared.storage.sql.model_to_dto import _to_source_fetch
from backend.shared.storage.sql.models.source_fetch import SourceFetchORM


class SourceFetchRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def get_by_crawl_target(self, crawl_target_id: uuid.UUID) -> Optional[SourceFetch]:
        with Session(self.engine) as session:
            orm = session.scalars(
                select(SourceFetchORM).where(SourceFetchORM.crawl_target_id == crawl_target_id)
            ).first()
            return _to_source_fetch(orm) if orm else None

    def list_by_crawl_targets(self, crawl_target_ids: list[uuid.UUID]) -> dict[uuid.UUID, SourceFetch]:
        """Fetch source provenance for a page of preparation targets at once."""
        if not crawl_target_ids:
            return {}
        with Session(self.engine) as session:
            rows = session.scalars(
                select(SourceFetchORM).where(SourceFetchORM.crawl_target_id.in_(crawl_target_ids))
            ).all()
            return {row.crawl_target_id: _to_source_fetch(row) for row in rows}
