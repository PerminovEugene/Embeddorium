import uuid

from sqlalchemy import func, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, selectinload

from backend.shared.models import Document
from backend.shared.storage.sql.models.document import DocumentORM
from backend.shared.storage.sql.model_to_dto import _to_document


class DocumentRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def save(self, document: Document) -> Document:
        with Session(self.engine) as session:
            orm_doc = DocumentORM(
                source_url=document.source_url,
                language=document.language,
            )
            session.add(orm_doc)
            session.commit()
            session.refresh(orm_doc)

            return _to_document(orm_doc)

    def get(self, document_id: uuid.UUID) -> Document | None:
        with Session(self.engine) as session:
            orm_doc = session.get(DocumentORM, document_id)
            return _to_document(orm_doc) if orm_doc else None

    def list_by_dataset(self, dataset_id: uuid.UUID, *, limit: int = 200, offset: int = 0) -> list[Document]:
        """Canonical parsed documents owned by a Dataset, newest first.

        This is the read a pipeline uses to enumerate the prepared corpus it
        will index, and what the Dataset UI lists for inspection.
        """
        with Session(self.engine) as session:
            stmt = (
                select(DocumentORM)
                .where(DocumentORM.dataset_id == dataset_id)
                .order_by(DocumentORM.created_at.desc())
                .limit(limit)
                .offset(offset)
            )
            return [_to_document(orm) for orm in session.scalars(stmt).all()]

    def count_by_dataset(self, dataset_id: uuid.UUID) -> int:
        with Session(self.engine) as session:
            stmt = select(func.count(DocumentORM.id)).where(DocumentORM.dataset_id == dataset_id)
            return int(session.execute(stmt).scalar_one())

    def get_by_crawl_target(self, crawl_target_id: uuid.UUID) -> Document | None:
        with Session(self.engine) as session:
            orm_doc = session.scalars(select(DocumentORM).where(DocumentORM.crawl_target_id == crawl_target_id)).first()
            return _to_document(orm_doc) if orm_doc else None

    def list_by_crawl_targets(self, crawl_target_ids: list[uuid.UUID]) -> dict[uuid.UUID, Document]:
        """Fetch canonical documents for a page of preparation targets at once."""
        if not crawl_target_ids:
            return {}
        with Session(self.engine) as session:
            rows = session.scalars(select(DocumentORM).where(DocumentORM.crawl_target_id.in_(crawl_target_ids))).all()
            return {row.crawl_target_id: _to_document(row) for row in rows if row.crawl_target_id is not None}

    def get_with_chunks(self, document_id: uuid.UUID) -> Document | None:
        with Session(self.engine) as session:
            orm_doc = session.get(
                DocumentORM,
                document_id,
                options=[selectinload(DocumentORM.chunks)],
            )

            return _to_document(orm_doc, include_chunks=True) if orm_doc else None
