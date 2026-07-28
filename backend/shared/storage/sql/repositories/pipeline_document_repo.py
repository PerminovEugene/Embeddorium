"""Per-(pipeline, document) indexing state (pipeline_documents).

The pipeline-owned counterpart to the Dataset's canonical documents. This repo
is how the indexing flow enumerates which prepared documents a pipeline still
has to chunk/embed, and how it locks a document for one pipeline without
touching the Dataset corpus or another pipeline's rows.
"""

from __future__ import annotations

import uuid
from typing import Iterable, Optional

from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from backend.shared.models import PipelineDocument, PipelineDocumentStatus
from backend.shared.storage.sql.model_to_dto import _to_pipeline_document
from backend.shared.storage.sql.models.chunk import DocumentChunkORM
from backend.shared.storage.sql.models.document import DocumentORM
from backend.shared.storage.sql.models.pipeline_document import PipelineDocumentORM
from backend.shared.storage.sql.repositories.paging import (
    apply_filter,
    apply_order,
    count_rows,
    text_filter,
)


class PipelineDocumentRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def ensure(
        self, pipeline_id: uuid.UUID, document_id: uuid.UUID
    ) -> PipelineDocument:
        """Idempotently create the (pipeline, document) indexing row (PENDING).

        Called when a pipeline is launched to register each prepared document it
        will index. Re-running is a no-op that returns the existing row, so a
        relaunched/retried pipeline never duplicates state.
        """
        with Session(self.engine) as session:
            stmt = (
                pg_insert(PipelineDocumentORM)
                .values(pipeline_id=pipeline_id, document_id=document_id)
                .on_conflict_do_nothing(
                    index_elements=[
                        PipelineDocumentORM.pipeline_id,
                        PipelineDocumentORM.document_id,
                    ]
                )
            )
            session.execute(stmt)
            session.commit()
            orm = session.scalars(
                select(PipelineDocumentORM).where(
                    PipelineDocumentORM.pipeline_id == pipeline_id,
                    PipelineDocumentORM.document_id == document_id,
                )
            ).first()
            return _to_pipeline_document(orm)

    def acquire(
        self,
        *,
        pipeline_id: uuid.UUID,
        document_id: uuid.UUID,
        from_statuses: Iterable[PipelineDocumentStatus],
        to_status: PipelineDocumentStatus,
    ) -> Optional[PipelineDocument]:
        """CAS status transition used as a per-(pipeline, document) lock.

        Mirrors ``CrawlTargetRepository.acquire`` but scoped to one pipeline's
        row, so two pipelines processing the same document never contend.
        """
        froms = [str(s) for s in from_statuses]
        with Session(self.engine) as session:
            stmt = (
                update(PipelineDocumentORM)
                .where(
                    PipelineDocumentORM.pipeline_id == pipeline_id,
                    PipelineDocumentORM.document_id == document_id,
                    PipelineDocumentORM.status.in_(froms),
                )
                .values(status=to_status)
                .returning(PipelineDocumentORM)
            )
            orm = session.execute(stmt).scalars().first()
            result = _to_pipeline_document(orm) if orm else None
            session.commit()
            return result

    def get(
        self, pipeline_id: uuid.UUID, document_id: uuid.UUID
    ) -> Optional[PipelineDocument]:
        with Session(self.engine) as session:
            orm = session.scalars(
                select(PipelineDocumentORM).where(
                    PipelineDocumentORM.pipeline_id == pipeline_id,
                    PipelineDocumentORM.document_id == document_id,
                )
            ).first()
            return _to_pipeline_document(orm) if orm else None

    def list_by_pipeline(self, pipeline_id: uuid.UUID) -> list[PipelineDocument]:
        with Session(self.engine) as session:
            stmt = select(PipelineDocumentORM).where(
                PipelineDocumentORM.pipeline_id == pipeline_id
            )
            return [_to_pipeline_document(o) for o in session.scalars(stmt).all()]

    def list_by_pipeline_page(
        self,
        pipeline_id: uuid.UUID,
        *,
        limit: int,
        offset: int,
        q: str = "",
        sort: str | None = None,
        descending: bool = False,
    ) -> tuple[list[tuple[PipelineDocument, str, int]], int]:
        """A page of indexing rows joined to what the UI needs to show them.

        Returns ``(rows, total)`` where each row is
        ``(PipelineDocument, source_url, chunk_count)``. The source URL comes
        from the Dataset's canonical document (a pipeline document has no URL of
        its own) and the chunk count is scoped to this pipeline, so two
        pipelines indexing the same document each report their own chunks. Both
        are resolved in one query to avoid N+1 lookups.

        Filtering and sorting run in SQL over the joined columns — a run can hold
        hundreds of thousands of documents, so "find the failed one" has to be a
        query, not a scan of every page.
        """
        chunk_counts = (
            select(
                DocumentChunkORM.document_id.label("document_id"),
                func.count(DocumentChunkORM.id).label("chunk_count"),
            )
            .where(DocumentChunkORM.pipeline_id == pipeline_id)
            .group_by(DocumentChunkORM.document_id)
            .subquery()
        )
        chunk_count = func.coalesce(chunk_counts.c.chunk_count, 0)
        stmt = (
            select(PipelineDocumentORM, DocumentORM.source_url, chunk_count)
            .join(DocumentORM, PipelineDocumentORM.document_id == DocumentORM.id)
            .outerjoin(
                chunk_counts,
                PipelineDocumentORM.document_id == chunk_counts.c.document_id,
            )
            .where(PipelineDocumentORM.pipeline_id == pipeline_id)
        )
        stmt = apply_filter(
            stmt,
            text_filter(
                q,
                DocumentORM.source_url,
                PipelineDocumentORM.status,
                PipelineDocumentORM.error,
            ),
        )
        stmt = apply_order(
            stmt,
            columns={
                "sourceUrl": DocumentORM.source_url,
                "status": PipelineDocumentORM.status,
                "chunkCount": chunk_count,
                "createdAt": PipelineDocumentORM.created_at,
                "updatedAt": PipelineDocumentORM.updated_at,
                "completedAt": PipelineDocumentORM.completed_at,
            },
            sort=sort,
            descending=descending,
            tiebreaker=PipelineDocumentORM.created_at,
        )
        with Session(self.engine) as session:
            total = count_rows(session, stmt)
            rows = session.execute(stmt.limit(limit).offset(offset)).all()
            return [
                (_to_pipeline_document(row[0]), row[1] or "", int(row[2])) for row in rows
            ], total

    def count_by_pipeline(self, pipeline_id: uuid.UUID) -> int:
        with Session(self.engine) as session:
            stmt = select(func.count(PipelineDocumentORM.id)).where(
                PipelineDocumentORM.pipeline_id == pipeline_id
            )
            return int(session.execute(stmt).scalar_one())

    def count_by_pipeline_in_status(
        self, pipeline_id: uuid.UUID, statuses: Iterable[PipelineDocumentStatus]
    ) -> int:
        wanted = [str(s) for s in statuses]
        with Session(self.engine) as session:
            stmt = select(func.count(PipelineDocumentORM.id)).where(
                PipelineDocumentORM.pipeline_id == pipeline_id,
                PipelineDocumentORM.status.in_(wanted),
            )
            return int(session.execute(stmt).scalar_one())
