from __future__ import annotations

import uuid
from typing import Optional

from sqlalchemy import delete as sql_delete, func, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from backend.shared.models import (
    CorpusPurgeCounts,
    Dataset,
    DatasetPreparationStatus,
)
from backend.shared.storage.sql.model_to_dto import _to_dataset
from backend.shared.storage.sql.models.crawl_target import CrawlTargetORM
from backend.shared.storage.sql.models.dataset import DatasetORM
from backend.shared.storage.sql.models.document import DocumentORM
from backend.shared.storage.sql.repositories.paging import simple_page

# API sort keys for the dataset list, mapped to columns.
_SORT_COLUMNS = {
    "name": DatasetORM.name,
    "sourceType": DatasetORM.source_type,
    "preparationStatus": DatasetORM.preparation_status,
    "preparedAt": DatasetORM.prepared_at,
    "createdAt": DatasetORM.created_at,
}


class DatasetRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def create(self, dataset: Dataset) -> Dataset:
        with Session(self.engine) as session:
            orm = DatasetORM(
                name=dataset.name,
                source_type=dataset.source_type,
                url=getattr(dataset, "url", None),
                paths=getattr(dataset, "paths", None),
            )
            session.add(orm)
            session.commit()
            session.refresh(orm)
            return _to_dataset(orm)

    def get(self, dataset_id: uuid.UUID) -> Optional[Dataset]:
        with Session(self.engine) as session:
            orm = session.get(DatasetORM, dataset_id)
            return _to_dataset(orm) if orm else None

    def list_recent(self, limit: int = 100) -> list[Dataset]:
        with Session(self.engine) as session:
            stmt = (
                select(DatasetORM).order_by(DatasetORM.created_at.desc()).limit(limit)
            )
            return [_to_dataset(orm) for orm in session.scalars(stmt).all()]

    def page(
        self,
        *,
        limit: int,
        offset: int,
        q: str = "",
        sort: str | None = None,
        descending: bool = True,
    ) -> tuple[list[Dataset], int]:
        """One filtered, ordered page of datasets with its matched total."""
        return simple_page(
            self.engine,
            DatasetORM,
            to_domain=_to_dataset,
            limit=limit,
            offset=offset,
            q=q,
            sort=sort,
            descending=descending,
            sort_columns=_SORT_COLUMNS,
            tiebreaker=DatasetORM.created_at,
            search_columns=(DatasetORM.name, DatasetORM.url),
        )

    def update(self, dataset_id: uuid.UUID, dataset: Dataset) -> Optional[Dataset]:
        with Session(self.engine) as session:
            orm = session.get(DatasetORM, dataset_id)
            if orm is None:
                return None
            new_url = getattr(dataset, "url", None)
            new_paths = getattr(dataset, "paths", None)
            # Changing the source identity (url/paths) or source_type makes any
            # previously prepared corpus stale: the parsed documents no longer
            # correspond to the configured sources, so the Dataset must be
            # prepared again before new pipelines use it. Do not silently keep a
            # "prepared" status pointing at changed configuration.
            source_changed = (
                orm.source_type != dataset.source_type
                or orm.url != new_url
                or list(orm.paths or []) != list(new_paths or [])
            )
            orm.name = dataset.name
            orm.source_type = dataset.source_type
            orm.url = new_url
            orm.paths = new_paths
            if source_changed:
                orm.preparation_status = DatasetPreparationStatus.NOT_PREPARED
                orm.prepared_at = None
            session.commit()
            session.refresh(orm)
            return _to_dataset(orm)

    def set_preparation_status(
        self,
        dataset_id: uuid.UUID,
        status: DatasetPreparationStatus,
        *,
        stamp_prepared_at: bool = False,
        corpus_fingerprint: str | None = None,
    ) -> Optional[Dataset]:
        """Advance a Dataset's preparation lifecycle.

        ``stamp_prepared_at`` records the completion time when moving into a
        terminal-prepared state; a move back to ``not_prepared`` (invalidation)
        clears it.

        Entering ``PREPARING`` bumps ``preparation_generation``. That counter is
        the cheap provenance marker Evaluation Sets pin themselves to: it always
        moves when the corpus *might* have changed, and the caller supplies the
        recomputed ``corpus_fingerprint`` on completion to establish whether it
        actually did. Judgments annotated against the previous corpus are then
        detectable rather than silently re-interpreted.
        """
        with Session(self.engine) as session:
            orm = session.get(DatasetORM, dataset_id)
            if orm is None:
                return None
            if (
                status == DatasetPreparationStatus.PREPARING
                and orm.preparation_status != DatasetPreparationStatus.PREPARING
            ):
                orm.preparation_generation = (orm.preparation_generation or 0) + 1
            orm.preparation_status = status
            if corpus_fingerprint is not None:
                orm.corpus_fingerprint = corpus_fingerprint
            if stamp_prepared_at:
                orm.prepared_at = func.now()
            elif status == DatasetPreparationStatus.NOT_PREPARED:
                orm.prepared_at = None
            session.commit()
            session.refresh(orm)
            return _to_dataset(orm)

    def get_prep_config(self, dataset_id: uuid.UUID) -> Optional[dict]:
        """Return the Dataset-owned preparation config snapshot (JSONB), or None
        if the dataset does not exist."""
        with Session(self.engine) as session:
            orm = session.get(DatasetORM, dataset_id)
            if orm is None:
                return None
            return dict(orm.prep_config or {})

    def set_prep_config(
        self, dataset_id: uuid.UUID, prep_config: dict
    ) -> Optional[Dataset]:
        """Replace the preparation config and invalidate the prepared corpus.

        Any change to fetch/parse/crawl/filter/normalization settings makes the
        prepared documents stale, so this resets ``preparation_status`` to
        ``not_prepared`` — an existing index keeps its provenance but new
        pipelines must wait for a fresh preparation.
        """
        with Session(self.engine) as session:
            orm = session.get(DatasetORM, dataset_id)
            if orm is None:
                return None
            orm.prep_config = dict(prep_config or {})
            orm.preparation_status = DatasetPreparationStatus.NOT_PREPARED
            orm.prepared_at = None
            session.commit()
            session.refresh(orm)
            return _to_dataset(orm)

    def purge_prepared_corpus(self, dataset_id: uuid.UUID) -> CorpusPurgeCounts:
        """Delete everything preparation produced for *dataset_id*; keep the row.

        Scoped strictly by ``dataset_id`` on both tables — never global, and
        never touching another Dataset's corpus. Two deletes are enough because
        the schema cascades the rest:

        * ``documents``      → ``document_chunks``, ``discovered_links``,
          ``pipeline_documents``, ``relevance_judgments``
        * ``crawl_targets``  → ``source_fetches``

        Documents are deleted first so ``crawl_targets.document_id`` /
        ``parent_document_id`` (both ``ON DELETE SET NULL``) are cleared before
        their rows go, and both statements run in one transaction so a failure
        can never leave targets without documents — a state the dedup gate would
        read as "already prepared" forever.

        The Dataset row itself, its ``prep_config`` and its
        ``preparation_generation`` survive: this resets the corpus, not the
        Dataset.
        """
        with Session(self.engine) as session:
            documents = session.execute(
                sql_delete(DocumentORM).where(DocumentORM.dataset_id == dataset_id)
            ).rowcount
            targets = session.execute(
                sql_delete(CrawlTargetORM).where(
                    CrawlTargetORM.dataset_id == dataset_id
                )
            ).rowcount
            session.commit()

        return CorpusPurgeCounts(
            documents=int(documents or 0),
            crawl_targets=int(targets or 0),
        )

    def delete(self, dataset_id: uuid.UUID) -> bool:
        with Session(self.engine) as session:
            orm = session.get(DatasetORM, dataset_id)
            if orm is None:
                return False
            session.delete(orm)
            session.commit()
            return True
