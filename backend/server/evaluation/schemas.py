"""API schemas for the evaluation endpoints (camelCase on the wire)."""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from backend.shared.models import (
    GRADE_LABELS,
    EvaluationCase,
    EvaluationRun,
    EvaluationRunResult,
    EvaluationSet,
    RelevanceGrade,
    RelevanceJudgment,
    SearchQuery,
)


class _CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


# --------------------------------------------------------------------- queries


class SearchQueryIn(_CamelModel):
    text: str
    label: str | None = None


class SearchQueryOut(_CamelModel):
    id: uuid.UUID
    text: str
    label: str | None = None
    is_saved: bool = False
    created_at: datetime | None = None
    updated_at: datetime | None = None
    # Populated on the delete-guard path so the UI can explain a refusal.
    evaluation_case_count: int = 0
    search_execution_count: int = 0


def query_to_out(
    query: SearchQuery, *, case_count: int = 0, execution_count: int = 0
) -> SearchQueryOut:
    return SearchQueryOut(
        id=query.id,
        text=query.text,
        label=query.label,
        is_saved=query.is_saved,
        created_at=query.created_at,
        updated_at=query.updated_at,
        evaluation_case_count=case_count,
        search_execution_count=execution_count,
    )


# ------------------------------------------------------------------ judgments


class JudgmentIn(_CamelModel):
    document_id: uuid.UUID
    start_offset: int
    end_offset: int
    grade: int = int(RelevanceGrade.RELEVANT)
    note: str = ""
    structural_path: str | None = None
    # What the user selected in the browser. The server compares it against the
    # canonical slice and rejects a mismatch, so an offset bug surfaces at
    # annotation time instead of silently corrupting the benchmark.
    expected_quote: str | None = None


class JudgmentPatch(_CamelModel):
    grade: int | None = None
    note: str | None = None


class JudgmentOut(_CamelModel):
    id: uuid.UUID
    case_id: uuid.UUID | None = None
    document_id: uuid.UUID
    start_offset: int
    end_offset: int
    quote: str
    grade: int
    grade_label: str
    note: str = ""
    structural_path: str | None = None
    created_at: datetime | None = None


def judgment_to_out(judgment: RelevanceJudgment) -> JudgmentOut:
    return JudgmentOut(
        id=judgment.id,
        case_id=judgment.case_id,
        document_id=judgment.document_id,
        start_offset=judgment.start_offset,
        end_offset=judgment.end_offset,
        quote=judgment.quote,
        grade=int(judgment.grade),
        grade_label=GRADE_LABELS[judgment.grade],
        note=judgment.note,
        structural_path=judgment.structural_path,
        created_at=judgment.created_at,
    )


# ---------------------------------------------------------------------- cases


class CaseIn(_CamelModel):
    """Either reference an existing query or create one inline from ``queryText``."""

    query_id: uuid.UUID | None = None
    query_text: str | None = None
    query_label: str | None = None
    notes: str = ""


class CasePatch(_CamelModel):
    no_relevant_passage: bool | None = None
    notes: str | None = None


class CaseOut(_CamelModel):
    id: uuid.UUID
    evaluation_set_id: uuid.UUID | None = None
    query_id: uuid.UUID
    query_text: str
    query_label: str | None = None
    no_relevant_passage: bool = False
    notes: str = ""
    position: int = 0
    judgments: list[JudgmentOut] = Field(default_factory=list)
    is_annotated: bool = False
    created_at: datetime | None = None


def case_to_out(case: EvaluationCase) -> CaseOut:
    return CaseOut(
        id=case.id,
        evaluation_set_id=case.evaluation_set_id,
        query_id=case.query_id,
        query_text=case.query_text,
        query_label=case.query_label,
        no_relevant_passage=case.no_relevant_passage,
        notes=case.notes,
        position=case.position,
        judgments=[judgment_to_out(j) for j in case.judgments],
        is_annotated=case.is_annotated,
        created_at=case.created_at,
    )


# ----------------------------------------------------------------------- sets


class EvaluationSetIn(_CamelModel):
    dataset_id: uuid.UUID
    name: str
    description: str = ""


class EvaluationSetPatch(_CamelModel):
    name: str | None = None
    description: str | None = None


class EvaluationSetOut(_CamelModel):
    id: uuid.UUID
    dataset_id: uuid.UUID
    dataset_name: str = ""
    name: str
    description: str = ""
    corpus_generation: int = 0
    corpus_fingerprint: str | None = None
    # "current" | "stale" | "unknown" — drives the review banner in the UI.
    corpus_state: str = "unknown"
    case_count: int = 0
    annotated_case_count: int = 0
    judgment_count: int = 0
    created_at: datetime | None = None
    updated_at: datetime | None = None


def set_to_out(evaluation_set: EvaluationSet) -> EvaluationSetOut:
    return EvaluationSetOut(
        id=evaluation_set.id,
        dataset_id=evaluation_set.dataset_id,
        dataset_name=evaluation_set.dataset_name,
        name=evaluation_set.name,
        description=evaluation_set.description,
        corpus_generation=evaluation_set.corpus_generation,
        corpus_fingerprint=evaluation_set.corpus_fingerprint,
        corpus_state=str(evaluation_set.corpus_state),
        case_count=evaluation_set.case_count,
        annotated_case_count=evaluation_set.annotated_case_count,
        judgment_count=evaluation_set.judgment_count,
        created_at=evaluation_set.created_at,
        updated_at=evaluation_set.updated_at,
    )


class StalenessOut(_CamelModel):
    corpus_state: str
    pinned_fingerprint: str | None = None
    current_fingerprint: str | None = None
    total_judgments: int = 0
    stale_judgments: list[dict] = Field(default_factory=list)
    is_runnable: bool = True


# ------------------------------------------------------------------ execution


class RunRequest(_CamelModel):
    """Launch an Evaluation Run.

    ``searchConfig`` is passed through to the production search path verbatim
    (topK, searchMethod, useReranking, rerankerProviderId, rerankerTopK), so
    evaluation cannot drift from what interactive search does with the same
    settings.
    """

    pipeline_ids: list[uuid.UUID]
    search_config: dict = Field(default_factory=dict)
    match_mode: str | None = None
    min_coverage: float | None = None
    k_values: list[int] | None = None


class CandidateRequest(_CamelModel):
    query_text: str
    pipeline_ids: list[uuid.UUID]
    search_config: dict = Field(default_factory=dict)


class RunResultOut(_CamelModel):
    id: uuid.UUID
    pipeline_id: uuid.UUID
    pipeline_name: str = ""
    case_id: uuid.UUID | None = None
    query_id: uuid.UUID | None = None
    query_text: str = ""
    results: list[dict] = Field(default_factory=list)
    metrics: dict = Field(default_factory=dict)
    latency_ms: float | None = None
    rerank_latency_ms: float | None = None
    result_count: int = 0
    error: str | None = None


def run_result_to_out(result: EvaluationRunResult) -> RunResultOut:
    return RunResultOut(
        id=result.id,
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


class RunOut(_CamelModel):
    id: uuid.UUID
    evaluation_set_id: uuid.UUID
    dataset_id: uuid.UUID
    corpus_generation: int = 0
    corpus_fingerprint: str | None = None
    status: str
    error: str | None = None
    config: dict = Field(default_factory=dict)
    metrics: dict = Field(default_factory=dict)
    created_at: datetime | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None
    results: list[RunResultOut] = Field(default_factory=list)


def run_to_out(run: EvaluationRun, *, include_results: bool = True) -> RunOut:
    return RunOut(
        id=run.id,
        evaluation_set_id=run.evaluation_set_id,
        dataset_id=run.dataset_id,
        corpus_generation=run.corpus_generation,
        corpus_fingerprint=run.corpus_fingerprint,
        status=str(run.status),
        error=run.error,
        config=run.config,
        metrics=run.metrics,
        created_at=run.created_at,
        started_at=run.started_at,
        completed_at=run.completed_at,
        results=(
            [run_result_to_out(r) for r in run.results] if include_results else []
        ),
    )
