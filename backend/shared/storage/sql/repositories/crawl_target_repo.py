from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Iterable, List, Optional

from sqlalchemy import ColumnElement, and_, case, func, select, update
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from backend.shared.models.crawl_target import (
    SKIP_REASON_NOT_RELEVANT,
    CrawlTarget,
    CrawlTargetStatus,
    PreparationOutcome,
    TERMINAL_OR_ACTIVE_STATUSES,
)
from backend.shared.storage.sql.models.crawl_target import CrawlTargetORM
from backend.shared.storage.sql.models.document import DocumentORM
from backend.shared.storage.sql.repositories.paging import (
    apply_filter,
    apply_order,
    fetch_page,
    text_filter,
)

# Statuses from which a target will never again produce Dataset-preparation
# work: it either finished (PROCESSED — parsed and its discovered links
# scheduled) or will never finish (skipped/failed). Crawl targets no longer
# carry chunk/embed progress at all — that is pipeline-owned state on
# pipeline_documents — so preparation terminality is purely about fetch/parse.
#
# This set is deliberately narrower than TERMINAL_OR_ACTIVE_STATUSES (which
# governs re-queue dedup): here FAILED_TRANSIENT/FAILED count as terminal too,
# because track_dataset_preparation only cares whether a target can still
# *produce* work, not whether the frontier manager would re-queue it.
_PREPARATION_TERMINAL_STATUSES = frozenset(
    {
        CrawlTargetStatus.PROCESSED,
        CrawlTargetStatus.SKIPPED,
        CrawlTargetStatus.SKIPPED_UNSUPPORTED,
        CrawlTargetStatus.FAILED_TRANSIENT,
        CrawlTargetStatus.FAILED_PERMANENT,
        CrawlTargetStatus.FAILED,
    }
)


def _has_document() -> ColumnElement[bool]:
    """Correlated EXISTS: did this target produce a canonical document?

    Producing a document is what makes a source "prepared", and it is the one
    part of the outcome that is not readable from the target row itself.
    """
    return (
        select(DocumentORM.id)
        .where(DocumentORM.crawl_target_id == CrawlTargetORM.id)
        .exists()
    )


def _outcome_case() -> ColumnElement[str]:
    """SQL mirror of :func:`preparation_outcome`.

    Kept branch-for-branch identical to the Python version: the API derives an
    outcome per row with that function, and filters/tallies on this expression,
    so any divergence would let a row be counted under one outcome and displayed
    under another.
    """
    status = CrawlTargetORM.status
    filtered_out = and_(
        status == CrawlTargetStatus.SKIPPED.value,
        CrawlTargetORM.skip_reason == SKIP_REASON_NOT_RELEVANT,
    )
    return case(
        (_has_document(), PreparationOutcome.PREPARED.value),
        (filtered_out, PreparationOutcome.FILTERED_OUT.value),
        (status.startswith("skipped"), PreparationOutcome.SKIPPED.value),
        (status.startswith("failed"), PreparationOutcome.FAILED.value),
        else_=PreparationOutcome.IN_PROGRESS.value,
    )


def _target_sort_columns() -> dict[str, ColumnElement]:
    """API sort keys accepted by the preparation endpoints, mapped to columns.

    Built on demand rather than at import: ``_outcome_case`` touches
    ``DocumentORM``, and constructing that expression while this module is still
    being imported would configure the ORM mappers before every model class is
    registered.
    """
    return {
        "url": CrawlTargetORM.original_url,
        "status": CrawlTargetORM.status,
        "outcome": _outcome_case(),
        "detail": CrawlTargetORM.error,
        "depth": CrawlTargetORM.depth,
        "createdAt": CrawlTargetORM.created_at,
        "updatedAt": CrawlTargetORM.updated_at,
        "processedAt": CrawlTargetORM.processed_at,
    }


def _to_crawl_target(orm: CrawlTargetORM) -> CrawlTarget:
    return CrawlTarget(
        id=orm.id,
        dataset_id=orm.dataset_id,
        pipeline_id=orm.pipeline_id,
        original_url=orm.original_url,
        normalized_url=orm.normalized_url,
        status=CrawlTargetStatus(orm.status),
        depth=orm.depth,
        document_id=orm.document_id,
        parent_chunk_id=orm.parent_chunk_id,
        parent_document_id=orm.parent_document_id,
        log_dir=orm.log_dir,
        error=orm.error,
        skip_reason=orm.skip_reason,
        created_at=orm.created_at,
        updated_at=orm.updated_at,
        processed_at=orm.processed_at,
    )


class CrawlTargetRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def save(self, target: CrawlTarget) -> CrawlTarget:
        with Session(self.engine) as session:
            orm = CrawlTargetORM(
                dataset_id=target.dataset_id,
                pipeline_id=target.pipeline_id,
                original_url=target.original_url,
                normalized_url=target.normalized_url,
                status=target.status,
                depth=target.depth,
                document_id=target.document_id,
                parent_chunk_id=target.parent_chunk_id,
                parent_document_id=target.parent_document_id,
                log_dir=target.log_dir,
                error=target.error,
                skip_reason=target.skip_reason,
            )
            session.add(orm)
            session.commit()
            session.refresh(orm)
            return _to_crawl_target(orm)

    def save_many(self, targets: list[CrawlTarget]) -> list[CrawlTarget]:
        with Session(self.engine) as session:
            orms = [
                CrawlTargetORM(
                    dataset_id=t.dataset_id,
                    pipeline_id=t.pipeline_id,
                    original_url=t.original_url,
                    normalized_url=t.normalized_url,
                    status=t.status,
                    depth=t.depth,
                    document_id=t.document_id,
                    parent_chunk_id=t.parent_chunk_id,
                    parent_document_id=t.parent_document_id,
                    log_dir=t.log_dir,
                    error=t.error,
                    skip_reason=t.skip_reason,
                )
                for t in targets
            ]
            session.add_all(orms)
            session.commit()
            for orm in orms:
                session.refresh(orm)
            return [_to_crawl_target(orm) for orm in orms]

    def update_status(
        self,
        target_id: uuid.UUID,
        status: CrawlTargetStatus,
        error: Optional[str] = None,
        skip_reason: Optional[str] = None,
        document_id: Optional[uuid.UUID] = None,
    ) -> Optional[CrawlTarget]:
        with Session(self.engine) as session:
            orm = session.get(CrawlTargetORM, target_id)
            if orm is None:
                return None
            orm.status = status
            if status == CrawlTargetStatus.PROCESSED:
                orm.processed_at = datetime.now(tz=timezone.utc)
            if error is not None:
                orm.error = error
            if skip_reason is not None:
                orm.skip_reason = skip_reason
            if document_id is not None:
                orm.document_id = document_id
            session.commit()
            session.refresh(orm)
            return _to_crawl_target(orm)

    def acquire(
        self,
        *,
        target_id: uuid.UUID,
        from_statuses: Iterable[CrawlTargetStatus],
        to_status: CrawlTargetStatus,
    ) -> Optional[CrawlTarget]:
        """Conditional ``status`` transition used as a processing lock.

        Atomically moves the target to ``to_status`` only if its current status
        is one of ``from_statuses``. Returns the updated target if this caller
        won the transition, or ``None`` if the row was already taken/advanced by
        someone else (caller should then skip).
        """
        froms = [str(s) for s in from_statuses]
        with Session(self.engine) as session:
            stmt = (
                update(CrawlTargetORM)
                .where(
                    CrawlTargetORM.id == target_id,
                    CrawlTargetORM.status.in_(froms),
                )
                .values(status=to_status)
                .returning(CrawlTargetORM)
            )
            orm = session.execute(stmt).scalars().first()
            target = _to_crawl_target(orm) if orm else None
            session.commit()
            return target

    def get(self, target_id: uuid.UUID) -> Optional[CrawlTarget]:
        with Session(self.engine) as session:
            orm = session.get(CrawlTargetORM, target_id)
            return _to_crawl_target(orm) if orm else None

    def get_by_document_id(self, document_id: uuid.UUID) -> Optional[CrawlTarget]:
        with Session(self.engine) as session:
            stmt = select(CrawlTargetORM).where(CrawlTargetORM.document_id == document_id)
            orm = session.scalars(stmt).first()
            return _to_crawl_target(orm) if orm else None

    def find_active_by_normalized_url(
        self,
        normalized_url: str,
        *,
        dataset_id: Optional[uuid.UUID] = None,
    ) -> Optional[CrawlTarget]:
        """Return an existing active target for this (dataset, URL) pair, or None.

        Dedup is scoped to ``dataset_id``: sources belong to a Dataset, so within
        one Dataset a source is prepared exactly once, and different Datasets may
        cover the same URL independently. Crucially, dedup is *not* scoped to a
        pipeline any more — preparing once is the whole point of the Dataset
        boundary, and pipelines never fetch.

        Transient failures (and the legacy ``FAILED``) are treated as
        re-queueable, so they are excluded; everything else (including permanent
        failures and skips) counts as "active" and blocks re-queueing.

        A NULL ``dataset_id`` (pre-split rows) never matches a call supplying a
        non-None ``dataset_id``, so old rows never block new preparations.
        """
        active = [str(s) for s in TERMINAL_OR_ACTIVE_STATUSES]
        with Session(self.engine) as session:
            stmt = select(CrawlTargetORM).where(
                CrawlTargetORM.dataset_id == dataset_id,
                CrawlTargetORM.normalized_url == normalized_url,
                CrawlTargetORM.status.in_(active),
            )
            orm = session.scalars(stmt).first()
            return _to_crawl_target(orm) if orm else None

    def count_active_for_dataset(self, dataset_id: uuid.UUID) -> int:
        """Count targets for *dataset_id* that can still produce preparation work.

        ``track_dataset_preparation`` waits for this to reach zero before marking
        the Dataset prepared: a target still in e.g. ``fetching`` or ``parsing``
        may yet produce a canonical document or enqueue more frontier entries.
        """
        terminal = [str(s) for s in _PREPARATION_TERMINAL_STATUSES]
        with Session(self.engine) as session:
            stmt = select(func.count(CrawlTargetORM.id)).where(
                CrawlTargetORM.dataset_id == dataset_id,
                CrawlTargetORM.status.notin_(terminal),
            )
            return int(session.scalar(stmt) or 0)

    def count_failed_for_dataset(self, dataset_id: uuid.UUID) -> int:
        """Count targets for *dataset_id* that failed permanently.

        A non-zero count is what turns a finished preparation into
        ``prepared_with_errors`` rather than ``prepared``.
        """
        failed = [
            str(CrawlTargetStatus.FAILED_PERMANENT),
            str(CrawlTargetStatus.FAILED),
        ]
        with Session(self.engine) as session:
            stmt = select(func.count(CrawlTargetORM.id)).where(
                CrawlTargetORM.dataset_id == dataset_id,
                CrawlTargetORM.status.in_(failed),
            )
            return int(session.scalar(stmt) or 0)

    def get_by_normalized_url(self, normalized_url: str) -> Optional[CrawlTarget]:
        with Session(self.engine) as session:
            stmt = select(CrawlTargetORM).where(CrawlTargetORM.normalized_url == normalized_url)
            orm = session.scalars(stmt).first()
            return _to_crawl_target(orm) if orm else None

    def get_discovered(self, limit: int = 100) -> list[CrawlTarget]:
        with Session(self.engine) as session:
            stmt = select(CrawlTargetORM).where(CrawlTargetORM.status == CrawlTargetStatus.DISCOVERED).limit(limit)
            return [_to_crawl_target(orm) for orm in session.scalars(stmt).all()]

    def count_by_dataset(self, dataset_id: uuid.UUID) -> int:
        """Total number of ``crawl_targets`` rows belonging to *dataset_id*."""
        with Session(self.engine) as session:
            stmt = select(func.count(CrawlTargetORM.id)).where(
                CrawlTargetORM.dataset_id == dataset_id,
            )
            return int(session.scalar(stmt) or 0)

    def list_by_dataset(
        self,
        dataset_id: uuid.UUID,
        *,
        limit: int,
        offset: int,
    ) -> List[CrawlTarget]:
        """Return a paginated page of preparation targets, oldest first.

        Unlike :meth:`list_by_pipeline` this carries no chunk count: chunks are
        produced by pipeline indexing, not by preparation, so a preparation
        target has nothing to count. Ordering by ``created_at ASC`` reflects the
        sequence in which the frontier discovered sources.
        """
        stmt = (
            select(CrawlTargetORM)
            .where(CrawlTargetORM.dataset_id == dataset_id)
            .order_by(CrawlTargetORM.created_at.asc())
            .limit(limit)
            .offset(offset)
        )
        with Session(self.engine) as session:
            return [_to_crawl_target(orm) for orm in session.scalars(stmt).all()]

    def page_by_dataset(
        self,
        dataset_id: uuid.UUID,
        *,
        limit: int,
        offset: int,
        q: str = "",
        sort: str | None = None,
        descending: bool = False,
        outcome: PreparationOutcome | None = None,
    ) -> tuple[List[CrawlTarget], int]:
        """One filtered, ordered page of a Dataset's preparation targets.

        Returns ``(targets, total)`` where *total* counts everything matching
        the filters, not just this page. Filtering happens in SQL rather than in
        the caller because a Dataset routinely holds tens of thousands of
        targets: paging a list the caller filtered in memory would either need
        the whole table in RAM or silently drop matches beyond the page.
        """
        stmt = self._filtered_by_dataset(dataset_id, q=q, outcome=outcome)
        stmt = apply_order(
            stmt,
            columns=_target_sort_columns(),
            sort=sort,
            descending=descending,
            tiebreaker=CrawlTargetORM.created_at,
        )
        with Session(self.engine) as session:
            rows, total = fetch_page(session, stmt, limit=limit, offset=offset)
            return [_to_crawl_target(orm) for orm in rows], total

    def count_outcomes_by_dataset(self, dataset_id: uuid.UUID, *, q: str = "") -> dict[PreparationOutcome, int]:
        """Tally preparation outcomes across a Dataset, honouring the text filter.

        The UI shows these totals beside a single page of results, so they must
        describe the whole filtered set. One grouped query keeps that from
        costing five round trips (or a full table read in Python).
        """
        filtered = self._filtered_by_dataset(dataset_id, q=q, outcome=None)
        outcome_column = _outcome_case().label("outcome")
        grouped = select(outcome_column, func.count()).select_from(CrawlTargetORM).group_by(outcome_column)
        if filtered.whereclause is not None:
            grouped = grouped.where(filtered.whereclause)

        # Seed every outcome at zero: a tally the UI renders as badges must show
        # "0 failed" rather than omitting the badge when nothing failed.
        counts = {outcome: 0 for outcome in PreparationOutcome}
        with Session(self.engine) as session:
            for value, count in session.execute(grouped).all():
                counts[PreparationOutcome(value)] = int(count)
        return counts

    def _filtered_by_dataset(
        self,
        dataset_id: uuid.UUID,
        *,
        q: str,
        outcome: PreparationOutcome | None,
    ):
        """Base SELECT for a Dataset's targets with the text/outcome filters applied."""
        stmt = select(CrawlTargetORM).where(CrawlTargetORM.dataset_id == dataset_id)
        stmt = apply_filter(
            stmt,
            text_filter(
                q,
                CrawlTargetORM.original_url,
                CrawlTargetORM.normalized_url,
                CrawlTargetORM.error,
                CrawlTargetORM.skip_reason,
            ),
        )
        if outcome is not None:
            stmt = stmt.where(_outcome_case() == outcome.value)
        return stmt
