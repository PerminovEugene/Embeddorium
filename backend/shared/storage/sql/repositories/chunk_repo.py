import uuid

from sqlalchemy import func, or_, select
from sqlalchemy import text as sql_text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, selectinload

from backend.shared.models import DocumentChunk
from backend.shared.storage.sql.model_to_dto import _to_chunk, _to_document
from backend.shared.storage.sql.models.chunk import DocumentChunkORM
from backend.shared.storage.sql.models.document import DocumentORM


class ChunkRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def save(self, chunk: DocumentChunk) -> DocumentChunk:
        with Session(self.engine) as session:
            orm_chunk = DocumentChunkORM(
                document_id=chunk.document_id,
                text=chunk.text,
                chunk_index=chunk.chunk_index,
                chunk_type=chunk.chunk_type,
                chunk_metadata=dict(chunk.chunk_metadata),
                start_offset=chunk.start_offset,
                end_offset=chunk.end_offset,
            )
            session.add(orm_chunk)
            session.commit()
            session.refresh(orm_chunk)

            return _to_chunk(orm_chunk)

    def save_many(self, chunks: list[DocumentChunk]) -> list[DocumentChunk]:
        with Session(self.engine) as session:
            orm_chunks = [
                DocumentChunkORM(
                    document_id=chunk.document_id,
                    text=chunk.text,
                    chunk_index=chunk.chunk_index,
                    chunk_type=chunk.chunk_type,
                    chunk_metadata=dict(chunk.chunk_metadata),
                    start_offset=chunk.start_offset,
                    end_offset=chunk.end_offset,
                )
                for chunk in chunks
            ]

            session.add_all(orm_chunks)
            session.commit()

            for orm_chunk in orm_chunks:
                session.refresh(orm_chunk)

            return [_to_chunk(orm_chunk) for orm_chunk in orm_chunks]

    def get_with_document(self, chunk_id: uuid.UUID) -> DocumentChunk | None:
        with Session(self.engine) as session:
            orm_chunk = session.get(
                DocumentChunkORM,
                chunk_id,
                options=[selectinload(DocumentChunkORM.document)],
            )

            if orm_chunk is None:
                return None

            result = _to_chunk(orm_chunk)
            result.document = _to_document(orm_chunk.document)

            return result

    def get_neighbors(self, document_id: str, chunk_index: int) -> list[DocumentChunk]:
        with Session(self.engine) as session:
            statement = (
                select(DocumentChunkORM)
                .where(
                    DocumentChunkORM.document_id == document_id,
                    or_(
                        DocumentChunkORM.chunk_index == chunk_index - 1,
                        DocumentChunkORM.chunk_index == chunk_index + 1,
                    ),
                )
                .options(selectinload(DocumentChunkORM.document))
            )
            orm_chunks = session.scalars(statement).all()
            result: list[DocumentChunk] = []
            for orm_chunk in orm_chunks:
                chunk = _to_chunk(orm_chunk)
                if orm_chunk.document is not None:
                    chunk.document = _to_document(orm_chunk.document)
                result.append(chunk)
            return result

    def list_by_document(self, document_id: uuid.UUID) -> list[DocumentChunk]:
        with Session(self.engine) as session:
            statement = (
                select(DocumentChunkORM)
                .where(DocumentChunkORM.document_id == document_id)
                .order_by(DocumentChunkORM.chunk_index)
            )
            return [_to_chunk(orm) for orm in session.scalars(statement).all()]

    def list_by_document_for_pipeline(
        self, document_id: uuid.UUID, pipeline_id: uuid.UUID
    ) -> list[DocumentChunk]:
        """Chunks one pipeline produced for one canonical Dataset document.

        Chunks are pipeline-owned, so indexing stages must always scope by
        ``pipeline_id``: another pipeline's chunks for the same document are a
        separate, independent set and must never be embedded, counted, or
        finalized as part of this pipeline's run.
        """
        with Session(self.engine) as session:
            statement = (
                select(DocumentChunkORM)
                .where(
                    DocumentChunkORM.document_id == document_id,
                    DocumentChunkORM.pipeline_id == pipeline_id,
                )
                .order_by(DocumentChunkORM.chunk_index)
            )
            return [_to_chunk(orm) for orm in session.scalars(statement).all()]

    def list_ids_by_dataset(self, dataset_id: uuid.UUID) -> list[uuid.UUID]:
        """Every chunk id derived from *dataset_id*'s canonical documents.

        Chunks are pipeline-owned but are reached through the Dataset's
        documents, so this spans **all** pipelines that indexed the Dataset —
        which is exactly the set that becomes orphaned when the corpus is
        re-prepared. Ids only: the caller uses them as Qdrant point ids, and
        loading chunk text for a corpus-sized delete would be pointless I/O.
        """
        stmt = (
            select(DocumentChunkORM.id)
            .join(DocumentORM, DocumentORM.id == DocumentChunkORM.document_id)
            .where(DocumentORM.dataset_id == dataset_id)
        )
        with Session(self.engine) as session:
            return list(session.scalars(stmt).all())

    def get_many(self, chunk_ids: list[uuid.UUID]) -> list[DocumentChunk]:
        if not chunk_ids:
            return []

        with Session(self.engine) as session:
            statement = (
                select(DocumentChunkORM)
                .where(DocumentChunkORM.id.in_(chunk_ids))
                .options(selectinload(DocumentChunkORM.document))
            )

            orm_chunks = session.scalars(statement).all()

            result: list[DocumentChunk] = []

            for orm_chunk in orm_chunks:
                chunk = _to_chunk(orm_chunk)

                if orm_chunk.document is not None:
                    chunk.document = _to_document(orm_chunk.document)

                result.append(chunk)

            return result

    def status_counts_for_pipeline(self, pipeline_id: uuid.UUID) -> dict[str, int]:
        """Aggregate chunk-status counts for the chunks written by *pipeline_id*.

        Groups ``document_chunks`` by ``status`` in a single query, rather than
        maintaining a mutable counter column. This keeps the numbers always
        consistent with the live chunk table (no separate counter to keep in
        sync as chunks are re-chunked/re-embedded) at the cost of one aggregate
        query per read, which is cheap relative to a pipeline's write volume.

        Scoped via ``document_chunks.pipeline_id``, which the chunk actor
        stamps on every row it writes. Do not scope this through
        ``crawl_targets`` instead: crawl targets are created during dataset
        preparation, which happens before any run exists, so their
        ``pipeline_id`` is NULL and joining through them counts nothing.

        Returns a dict keyed by ``document_chunks.status`` (e.g.
        ``{"pending": 3, "embedded": 12}``); a status with zero matching
        chunks is simply absent from the result.
        """
        stmt = (
            select(DocumentChunkORM.status, func.count(DocumentChunkORM.id))
            .where(DocumentChunkORM.pipeline_id == pipeline_id)
            .group_by(DocumentChunkORM.status)
        )
        with Session(self.engine) as session:
            rows = session.execute(stmt).all()
            return {status: int(count) for status, count in rows}

    def search_bm25(
        self,
        query: str,
        limit: int = 10,
        pipeline_id: uuid.UUID | None = None,
    ) -> list[tuple[DocumentChunk, float]]:
        """BM25 full-text search over ``document_chunks.text`` via the
        ``pg_textsearch`` extension (see migration 025 and
        https://www.pedroalonso.net/blog/postgres-bm25-search/).

        pg_textsearch adds a ``bm25`` index access method plus the ``<@>``
        operator. The operator is not modeled by the ORM (SQLAlchemy has no
        concept of it), so ranking is done with a raw, parameter-bound
        ``sqlalchemy.text()`` statement rather than ``select()`` — *never*
        string-format ``query`` (or ``pipeline_id``) into the SQL, both are
        bound as ``:query``/``:pipeline_id`` so they are always treated as
        data, not SQL.

        When ``pipeline_id`` is given, the ranking is scoped to the chunks of
        that pipeline run only, by filtering on ``document_chunks.pipeline_id``
        (migration 033) — the same column ``status_counts_for_pipeline`` uses
        to scope chunks to a run. This mirrors how dense search is scoped to one
        run via Qdrant's ``pipeline_id`` payload filter, so a run's BM25 half
        only ranks its own chunks rather than every chunk ever written across
        all runs. When omitted (the default), the search spans every chunk,
        preserving the original all-runs behaviour for existing callers.

        Importantly, ``<@>`` returns a *negated* BM25 score: lower (more
        negative) means a *better* match, which is why this method
        ``ORDER BY score ASC`` — that is the ascending order the bm25 index
        is built to serve efficiently, not a bug. Do not flip this to DESC
        without also flipping the meaning of "best".

        Implementation is two steps:
          1. Run the raw ranking query to get ``(chunk_id, score)`` pairs in
             best-first order, LIMIT-ed in the database rather than in
             Python.
          2. Hydrate those ids into full ``DocumentChunk`` domain objects via
             the ORM (``selectinload`` on ``document``, mirroring
             ``get_many``) so callers can access ``chunk.document`` — the raw
             query only ever selects ``id``/``score``, never chunk columns,
             so this stays a single source of truth for ORM -> DTO mapping
             (``_to_chunk``/``_to_document``).
        Step 2 does not preserve rank order on its own (it queries by
        ``IN (...)``), so the scores from step 1 are re-attached to the
        hydrated chunks and the result is re-sorted by score to restore the
        original BM25 ranking.

        Returns a list of ``(chunk, score)`` tuples, best match first, of at
        most ``limit`` entries (fewer if there are fewer matching rows, or if
        a matched chunk was deleted between step 1 and step 2). The raw score
        is returned rather than discarded because "lower is better" is not
        obvious to callers and a caller displaying results likely wants to
        show/compare it.
        """
        with Session(self.engine) as session:
            params: dict[str, object] = {"query": query, "limit": limit}
            if pipeline_id is None:
                rank_stmt = sql_text(
                    """
                    SELECT id, text <@> :query AS score
                    FROM document_chunks
                    ORDER BY score ASC
                    LIMIT :limit
                    """
                )
            else:
                # Scope the ranking to this run's chunks via the chunk's own
                # ``pipeline_id`` (migration 033) — the same column
                # ``status_counts_for_pipeline`` filters on, and the direct
                # counterpart of the Qdrant ``pipeline_id`` payload filter the
                # dense half uses. The old ``crawl_targets`` join is wrong under
                # the Dataset-owned model: ``crawl_targets.pipeline_id`` is a
                # legacy, now-nullable column (migration 032) that never holds
                # the searching run's id, so joining through it matched zero
                # rows and made BM25 always return an empty list. pipeline_id is
                # bound and CAST to uuid so the raw driver never has to guess
                # its type.
                rank_stmt = sql_text(
                    """
                    SELECT id, text <@> :query AS score
                    FROM document_chunks
                    WHERE pipeline_id = CAST(:pipeline_id AS uuid)
                    ORDER BY score ASC
                    LIMIT :limit
                    """
                )
                params["pipeline_id"] = str(pipeline_id)
            ranked_rows = session.execute(rank_stmt, params).all()

            if not ranked_rows:
                return []

            score_by_id = {row.id: float(row.score) for row in ranked_rows}
            rank_order = [row.id for row in ranked_rows]

            hydrate_stmt = (
                select(DocumentChunkORM)
                .where(DocumentChunkORM.id.in_(rank_order))
                .options(selectinload(DocumentChunkORM.document))
            )
            orm_chunks_by_id = {
                orm_chunk.id: orm_chunk
                for orm_chunk in session.scalars(hydrate_stmt).all()
            }

            results: list[tuple[DocumentChunk, float]] = []
            for chunk_id in rank_order:
                orm_chunk = orm_chunks_by_id.get(chunk_id)
                if orm_chunk is None:
                    # Deleted between the ranking query and hydration; skip
                    # rather than error, the rank list is best-effort.
                    continue

                chunk = _to_chunk(orm_chunk)
                if orm_chunk.document is not None:
                    chunk.document = _to_document(orm_chunk.document)

                results.append((chunk, score_by_id[chunk_id]))

            return results
