"""Persistence for the retrieval-evaluation domain.

One repository covers the whole aggregate (sets, cases, judgments, runs,
results) because those entities are never read or written independently of
their set — a judgment outside its case, or a case outside its set, has no
meaning. Splitting them into five repositories would spread one transactional
boundary across five objects without buying any reuse.
"""

from __future__ import annotations

import uuid
from typing import Optional

from sqlalchemy import delete as sql_delete, func, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from backend.shared.models import (
    EvaluationCase,
    EvaluationRun,
    EvaluationRunResult,
    EvaluationSet,
    RelevanceJudgment,
)
from backend.shared.storage.sql.model_to_dto import (
    _to_evaluation_case,
    _to_evaluation_run,
    _to_evaluation_run_result,
    _to_evaluation_set,
    _to_relevance_judgment,
)
from backend.shared.storage.sql.models.document import DocumentORM
from backend.shared.storage.sql.models.evaluation import (
    EvaluationCaseORM,
    EvaluationRunORM,
    EvaluationRunResultORM,
    EvaluationSetORM,
    RelevanceJudgmentORM,
)
from backend.shared.storage.sql.repositories.paging import simple_page

# API sort keys for the evaluation-set and evaluation-run lists.
_SET_SORT_COLUMNS = {
    "name": EvaluationSetORM.name,
    "createdAt": EvaluationSetORM.created_at,
    "updatedAt": EvaluationSetORM.updated_at,
}

_RUN_SORT_COLUMNS = {
    "status": EvaluationRunORM.status,
    "createdAt": EvaluationRunORM.created_at,
    "startedAt": EvaluationRunORM.started_at,
    "completedAt": EvaluationRunORM.completed_at,
}


class EvaluationRepository:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    # ------------------------------------------------------------------ sets

    def create_set(self, evaluation_set: EvaluationSet) -> EvaluationSet:
        with Session(self.engine) as session:
            orm = EvaluationSetORM(
                dataset_id=evaluation_set.dataset_id,
                name=evaluation_set.name,
                description=evaluation_set.description,
                corpus_generation=evaluation_set.corpus_generation,
                corpus_fingerprint=evaluation_set.corpus_fingerprint,
            )
            session.add(orm)
            session.commit()
            session.refresh(orm)
            return _to_evaluation_set(orm)

    def get_set(self, set_id: uuid.UUID) -> Optional[EvaluationSet]:
        with Session(self.engine) as session:
            orm = session.get(EvaluationSetORM, set_id)
            return _to_evaluation_set(orm) if orm else None

    def list_sets(
        self, *, dataset_id: uuid.UUID | None = None, limit: int = 100
    ) -> list[EvaluationSet]:
        with Session(self.engine) as session:
            stmt = select(EvaluationSetORM)
            if dataset_id is not None:
                stmt = stmt.where(EvaluationSetORM.dataset_id == dataset_id)
            stmt = stmt.order_by(EvaluationSetORM.created_at.desc()).limit(limit)
            return [_to_evaluation_set(orm) for orm in session.scalars(stmt).all()]

    def page_sets(
        self,
        *,
        limit: int,
        offset: int,
        q: str = "",
        sort: str | None = None,
        descending: bool = True,
        dataset_id: uuid.UUID | None = None,
    ) -> tuple[list[EvaluationSet], int]:
        """One filtered, ordered page of evaluation sets with its matched total."""
        return simple_page(
            self.engine,
            EvaluationSetORM,
            to_domain=_to_evaluation_set,
            limit=limit,
            offset=offset,
            q=q,
            sort=sort,
            descending=descending,
            sort_columns=_SET_SORT_COLUMNS,
            tiebreaker=EvaluationSetORM.created_at,
            search_columns=(EvaluationSetORM.name, EvaluationSetORM.description),
            where=None if dataset_id is None else EvaluationSetORM.dataset_id == dataset_id,
        )

    def update_set(
        self,
        set_id: uuid.UUID,
        *,
        name: str | None = None,
        description: str | None = None,
        corpus_generation: int | None = None,
        corpus_fingerprint: str | None = None,
    ) -> Optional[EvaluationSet]:
        """Patch a set's editable fields.

        The corpus pin is only ever moved when explicitly passed — an ordinary
        rename must never silently re-pin the set onto a changed corpus and
        make stale judgments look current.
        """
        with Session(self.engine) as session:
            orm = session.get(EvaluationSetORM, set_id)
            if orm is None:
                return None
            if name is not None:
                orm.name = name
            if description is not None:
                orm.description = description
            if corpus_generation is not None:
                orm.corpus_generation = corpus_generation
                orm.corpus_fingerprint = corpus_fingerprint
            orm.updated_at = func.now()
            session.commit()
            session.refresh(orm)
            return _to_evaluation_set(orm)

    def delete_set(self, set_id: uuid.UUID) -> bool:
        with Session(self.engine) as session:
            orm = session.get(EvaluationSetORM, set_id)
            if orm is None:
                return False
            session.delete(orm)
            session.commit()
            return True

    def count_runs_for_set(self, set_id: uuid.UUID) -> int:
        with Session(self.engine) as session:
            return int(
                session.execute(
                    select(func.count(EvaluationRunORM.id)).where(
                        EvaluationRunORM.evaluation_set_id == set_id
                    )
                ).scalar_one()
            )

    # ----------------------------------------------------------------- cases

    def create_case(self, case: EvaluationCase) -> EvaluationCase:
        with Session(self.engine) as session:
            orm = EvaluationCaseORM(
                evaluation_set_id=case.evaluation_set_id,
                query_id=case.query_id,
                no_relevant_passage=case.no_relevant_passage,
                notes=case.notes,
                position=case.position,
            )
            session.add(orm)
            session.commit()
            session.refresh(orm)
            return _to_evaluation_case(orm)

    def get_case(self, case_id: uuid.UUID) -> Optional[EvaluationCase]:
        with Session(self.engine) as session:
            orm = session.get(EvaluationCaseORM, case_id)
            return _to_evaluation_case(orm) if orm else None

    def list_cases(self, set_id: uuid.UUID) -> list[EvaluationCase]:
        with Session(self.engine) as session:
            stmt = (
                select(EvaluationCaseORM)
                .where(EvaluationCaseORM.evaluation_set_id == set_id)
                .order_by(
                    EvaluationCaseORM.position.asc(),
                    EvaluationCaseORM.created_at.asc(),
                )
            )
            return [_to_evaluation_case(orm) for orm in session.scalars(stmt).all()]

    def update_case(
        self,
        case_id: uuid.UUID,
        *,
        no_relevant_passage: bool | None = None,
        notes: str | None = None,
        position: int | None = None,
    ) -> Optional[EvaluationCase]:
        with Session(self.engine) as session:
            orm = session.get(EvaluationCaseORM, case_id)
            if orm is None:
                return None
            if no_relevant_passage is not None:
                orm.no_relevant_passage = no_relevant_passage
            if notes is not None:
                orm.notes = notes
            if position is not None:
                orm.position = position
            session.commit()
            session.refresh(orm)
            return _to_evaluation_case(orm)

    def delete_case(self, case_id: uuid.UUID) -> bool:
        with Session(self.engine) as session:
            orm = session.get(EvaluationCaseORM, case_id)
            if orm is None:
                return False
            session.delete(orm)
            session.commit()
            return True

    # ------------------------------------------------------------- judgments

    def create_judgment(self, judgment: RelevanceJudgment) -> RelevanceJudgment:
        with Session(self.engine) as session:
            orm = RelevanceJudgmentORM(
                case_id=judgment.case_id,
                document_id=judgment.document_id,
                start_offset=judgment.start_offset,
                end_offset=judgment.end_offset,
                quote=judgment.quote,
                quote_hash=judgment.quote_hash,
                structural_path=judgment.structural_path,
                grade=int(judgment.grade),
                note=judgment.note,
            )
            session.add(orm)
            session.commit()
            session.refresh(orm)
            return _to_relevance_judgment(orm)

    def get_judgment(self, judgment_id: uuid.UUID) -> Optional[RelevanceJudgment]:
        with Session(self.engine) as session:
            orm = session.get(RelevanceJudgmentORM, judgment_id)
            return _to_relevance_judgment(orm) if orm else None

    def list_judgments_for_case(self, case_id: uuid.UUID) -> list[RelevanceJudgment]:
        with Session(self.engine) as session:
            stmt = (
                select(RelevanceJudgmentORM)
                .where(RelevanceJudgmentORM.case_id == case_id)
                .order_by(
                    RelevanceJudgmentORM.document_id,
                    RelevanceJudgmentORM.start_offset,
                )
            )
            return [_to_relevance_judgment(orm) for orm in session.scalars(stmt).all()]

    def list_judgments_for_set(self, set_id: uuid.UUID) -> list[RelevanceJudgment]:
        """Every judgment in a set, in one query.

        Used by the annotation workspace (to highlight all existing passages)
        and by the staleness check (which re-slices each one), both of which
        would otherwise issue a query per case.
        """
        with Session(self.engine) as session:
            stmt = (
                select(RelevanceJudgmentORM)
                .join(
                    EvaluationCaseORM,
                    EvaluationCaseORM.id == RelevanceJudgmentORM.case_id,
                )
                .where(EvaluationCaseORM.evaluation_set_id == set_id)
                .order_by(RelevanceJudgmentORM.created_at.asc())
            )
            return [_to_relevance_judgment(orm) for orm in session.scalars(stmt).all()]

    def update_judgment(
        self,
        judgment_id: uuid.UUID,
        *,
        grade: int | None = None,
        note: str | None = None,
    ) -> Optional[RelevanceJudgment]:
        """Change a judgment's grade or note.

        Offsets and quote are deliberately immutable: moving a span is a new
        annotation decision, and silently rewriting it would invalidate any
        completed run that scored against the original span.
        """
        with Session(self.engine) as session:
            orm = session.get(RelevanceJudgmentORM, judgment_id)
            if orm is None:
                return None
            if grade is not None:
                orm.grade = grade
            if note is not None:
                orm.note = note
            session.commit()
            session.refresh(orm)
            return _to_relevance_judgment(orm)

    def delete_judgment(self, judgment_id: uuid.UUID) -> bool:
        with Session(self.engine) as session:
            orm = session.get(RelevanceJudgmentORM, judgment_id)
            if orm is None:
                return False
            session.delete(orm)
            session.commit()
            return True

    def count_judgments_by_case(self, set_id: uuid.UUID) -> dict[uuid.UUID, int]:
        with Session(self.engine) as session:
            stmt = (
                select(
                    RelevanceJudgmentORM.case_id,
                    func.count(RelevanceJudgmentORM.id),
                )
                .join(
                    EvaluationCaseORM,
                    EvaluationCaseORM.id == RelevanceJudgmentORM.case_id,
                )
                .where(EvaluationCaseORM.evaluation_set_id == set_id)
                .group_by(RelevanceJudgmentORM.case_id)
            )
            return {row[0]: int(row[1]) for row in session.execute(stmt).all()}

    def count_judgments_for_dataset(self, dataset_id: uuid.UUID) -> int:
        """Judgments annotated against *dataset_id*'s canonical documents.

        Counted through ``documents.dataset_id`` rather than through the owning
        Evaluation Set, because that is precisely the set of rows Postgres would
        cascade-delete along with the documents (``relevance_judgments
        .document_id ... ON DELETE CASCADE``). Callers use it to refuse to
        destroy hand-made ground truth without an explicit opt-in.
        """
        with Session(self.engine) as session:
            stmt = (
                select(func.count(RelevanceJudgmentORM.id))
                .join(
                    DocumentORM,
                    DocumentORM.id == RelevanceJudgmentORM.document_id,
                )
                .where(DocumentORM.dataset_id == dataset_id)
            )
            return int(session.scalar(stmt) or 0)

    # ------------------------------------------------------------------ runs

    def create_run(self, run: EvaluationRun) -> EvaluationRun:
        with Session(self.engine) as session:
            orm = EvaluationRunORM(
                evaluation_set_id=run.evaluation_set_id,
                dataset_id=run.dataset_id,
                corpus_generation=run.corpus_generation,
                corpus_fingerprint=run.corpus_fingerprint,
                status=str(run.status),
                config=run.config,
                metrics=run.metrics,
            )
            session.add(orm)
            session.commit()
            session.refresh(orm)
            return _to_evaluation_run(orm)

    def get_run(self, run_id: uuid.UUID) -> Optional[EvaluationRun]:
        with Session(self.engine) as session:
            orm = session.get(EvaluationRunORM, run_id)
            return _to_evaluation_run(orm) if orm else None

    def list_runs(
        self, *, set_id: uuid.UUID | None = None, limit: int = 100
    ) -> list[EvaluationRun]:
        with Session(self.engine) as session:
            stmt = select(EvaluationRunORM)
            if set_id is not None:
                stmt = stmt.where(EvaluationRunORM.evaluation_set_id == set_id)
            stmt = stmt.order_by(EvaluationRunORM.created_at.desc()).limit(limit)
            return [_to_evaluation_run(orm) for orm in session.scalars(stmt).all()]

    def page_runs(
        self,
        *,
        limit: int,
        offset: int,
        q: str = "",
        sort: str | None = None,
        descending: bool = True,
        set_id: uuid.UUID | None = None,
    ) -> tuple[list[EvaluationRun], int]:
        """One filtered, ordered page of evaluation runs with its matched total."""
        return simple_page(
            self.engine,
            EvaluationRunORM,
            to_domain=_to_evaluation_run,
            limit=limit,
            offset=offset,
            q=q,
            sort=sort,
            descending=descending,
            sort_columns=_RUN_SORT_COLUMNS,
            tiebreaker=EvaluationRunORM.created_at,
            search_columns=(EvaluationRunORM.status, EvaluationRunORM.error),
            where=None if set_id is None else EvaluationRunORM.evaluation_set_id == set_id,
        )

    def update_run_status(
        self,
        run_id: uuid.UUID,
        *,
        status: str,
        error: str | None = None,
        metrics: dict | None = None,
        started: bool = False,
        completed: bool = False,
    ) -> Optional[EvaluationRun]:
        with Session(self.engine) as session:
            orm = session.get(EvaluationRunORM, run_id)
            if orm is None:
                return None
            orm.status = status
            if error is not None:
                orm.error = error
            if metrics is not None:
                orm.metrics = metrics
            if started:
                orm.started_at = func.now()
            if completed:
                orm.completed_at = func.now()
            session.commit()
            session.refresh(orm)
            return _to_evaluation_run(orm)

    def delete_run(self, run_id: uuid.UUID) -> bool:
        with Session(self.engine) as session:
            orm = session.get(EvaluationRunORM, run_id)
            if orm is None:
                return False
            session.delete(orm)
            session.commit()
            return True

    # ----------------------------------------------------------- run results

    def add_run_results(self, results: list[EvaluationRunResult]) -> None:
        """Bulk-insert one run's per-(pipeline, case) results."""
        if not results:
            return
        with Session(self.engine) as session:
            session.add_all(
                [
                    EvaluationRunResultORM(
                        run_id=result.run_id,
                        pipeline_id=result.pipeline_id,
                        pipeline_name=result.pipeline_name,
                        case_id=result.case_id,
                        query_id=result.query_id,
                        query_text=result.query_text,
                        results=result.results,
                        metrics=result.metrics,
                        latency_ms=result.latency_ms,
                        rerank_latency_ms=result.rerank_latency_ms,
                        result_count=result.result_count,
                        error=result.error,
                    )
                    for result in results
                ]
            )
            session.commit()

    def list_run_results(self, run_id: uuid.UUID) -> list[EvaluationRunResult]:
        with Session(self.engine) as session:
            stmt = (
                select(EvaluationRunResultORM)
                .where(EvaluationRunResultORM.run_id == run_id)
                .order_by(EvaluationRunResultORM.created_at.asc())
            )
            return [
                _to_evaluation_run_result(orm) for orm in session.scalars(stmt).all()
            ]

    def clear_run_results(self, run_id: uuid.UUID) -> None:
        with Session(self.engine) as session:
            session.execute(
                sql_delete(EvaluationRunResultORM).where(
                    EvaluationRunResultORM.run_id == run_id
                )
            )
            session.commit()
