"""HTTP routes for the evaluation domain.

A thin controller: every rule lives in ``service.py`` (annotation, lifecycle,
validation) or ``runner.py`` (execution). Handlers translate
``EvaluationError`` into the HTTP status it carries and nothing more, so the
same rules apply regardless of who calls them.

Search Query CRUD lives here rather than in the search router because queries
are now a domain of their own, shared by search and evaluation; putting them
under ``/search`` would re-imply that a query belongs to a search execution.
"""

from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from qdrant_client import QdrantClient

from backend.server.common import Page, PageParams, page_params
from backend.server.dependencies import get_qdrant_client, get_sql_store
from backend.server.evaluation import service
from backend.server.evaluation.matching import MatchMode, MatchPolicy
from backend.server.evaluation.metrics import DEFAULT_K_VALUES
from backend.server.evaluation.runner import execute_run, suggest_candidates
from backend.server.evaluation.schemas import (
    CandidateRequest,
    CaseIn,
    CaseOut,
    CasePatch,
    EvaluationSetIn,
    EvaluationSetOut,
    EvaluationSetPatch,
    JudgmentIn,
    JudgmentOut,
    JudgmentPatch,
    RunOut,
    RunRequest,
    SearchQueryIn,
    SearchQueryOut,
    StalenessOut,
    case_to_out,
    judgment_to_out,
    query_to_out,
    run_to_out,
    set_to_out,
)
from backend.shared.models import SearchQuery
from backend.shared.storage.sql.sql_store import SqlStore

router = APIRouter(tags=["evaluation"])


def _handle(exc: service.EvaluationError) -> HTTPException:
    return HTTPException(status_code=exc.status, detail=exc.message)


# --------------------------------------------------------------------------- #
# Search Queries                                                               #
# --------------------------------------------------------------------------- #


_query_page = page_params(
    sortable=("text", "label", "createdAt", "updatedAt"),
    default_sort="createdAt",
)


@router.get(
    "/search-queries",
    response_model=Page[SearchQueryOut],
    response_model_by_alias=True,
)
async def list_search_queries(
    saved_only: bool = Query(
        True,
        alias="savedOnly",
        description=(
            "Default true: the ad-hoc rows written by every past search launch are history, not a reusable library."
        ),
    ),
    params: PageParams = Depends(_query_page),
    store: SqlStore = Depends(get_sql_store),
) -> Page[SearchQueryOut]:
    queries, total = store.search_queries.page(
        limit=params.limit,
        offset=params.offset,
        q=params.q,
        sort=params.sort,
        descending=params.descending,
        saved_only=saved_only,
    )
    return Page.of([query_to_out(q) for q in queries], total, params)


@router.post(
    "/search-queries", response_model=SearchQueryOut, response_model_by_alias=True
)
async def create_search_query(
    payload: SearchQueryIn, store: SqlStore = Depends(get_sql_store)
):
    """Create a reusable query, reusing an identical saved one if it exists."""
    if not payload.text.strip():
        raise HTTPException(status_code=400, detail="Query text is required")
    existing = store.search_queries.find_saved_by_text(payload.text)
    if existing is not None:
        return query_to_out(existing)
    created = store.search_queries.create(
        SearchQuery(text=payload.text, label=payload.label, is_saved=True)
    )
    return query_to_out(created)


@router.get(
    "/search-queries/{query_id}",
    response_model=SearchQueryOut,
    response_model_by_alias=True,
)
async def get_search_query(
    query_id: uuid.UUID, store: SqlStore = Depends(get_sql_store)
):
    query = store.search_queries.get(query_id)
    if query is None:
        raise HTTPException(status_code=404, detail="Search query not found")
    cases, executions = store.search_queries.reference_counts(query_id)
    return query_to_out(query, case_count=cases, execution_count=executions)


@router.put(
    "/search-queries/{query_id}",
    response_model=SearchQueryOut,
    response_model_by_alias=True,
)
async def update_search_query(
    query_id: uuid.UUID,
    payload: SearchQueryIn,
    store: SqlStore = Depends(get_sql_store),
):
    """Edit a query's text or label.

    Past executions are untouched: each carries its own immutable
    ``rendered_text`` snapshot, so completed searches and Evaluation Runs keep
    describing what actually ran.
    """
    existing = store.search_queries.get(query_id)
    if existing is None:
        raise HTTPException(status_code=404, detail="Search query not found")
    existing.text = payload.text
    existing.label = payload.label
    existing.is_saved = True
    updated = store.search_queries.update(query_id, existing)
    return query_to_out(updated)


@router.delete("/search-queries/{query_id}")
async def delete_search_query(
    query_id: uuid.UUID, store: SqlStore = Depends(get_sql_store)
):
    try:
        service.delete_query(store, query_id)
    except service.EvaluationError as exc:
        raise _handle(exc)
    return {"status": "deleted"}


# --------------------------------------------------------------------------- #
# Evaluation Sets                                                              #
# --------------------------------------------------------------------------- #


_set_page = page_params(
    sortable=("name", "createdAt", "updatedAt"),
    default_sort="createdAt",
)


@router.get(
    "/evaluation-sets",
    response_model=Page[EvaluationSetOut],
    response_model_by_alias=True,
)
async def list_evaluation_sets(
    dataset_id: uuid.UUID | None = Query(None, alias="datasetId"),
    params: PageParams = Depends(_set_page),
    store: SqlStore = Depends(get_sql_store),
) -> Page[EvaluationSetOut]:
    sets, total = service.page_sets(store, params, dataset_id=dataset_id)
    return Page.of([set_to_out(s) for s in sets], total, params)


@router.post(
    "/evaluation-sets", response_model=EvaluationSetOut, response_model_by_alias=True
)
async def create_evaluation_set(
    payload: EvaluationSetIn, store: SqlStore = Depends(get_sql_store)
):
    try:
        created = service.create_set(
            store,
            dataset_id=payload.dataset_id,
            name=payload.name,
            description=payload.description,
        )
    except service.EvaluationError as exc:
        raise _handle(exc)
    return set_to_out(created)


@router.get(
    "/evaluation-sets/{set_id}",
    response_model=EvaluationSetOut,
    response_model_by_alias=True,
)
async def get_evaluation_set(
    set_id: uuid.UUID, store: SqlStore = Depends(get_sql_store)
):
    try:
        return set_to_out(service.get_set(store, set_id))
    except service.EvaluationError as exc:
        raise _handle(exc)


@router.patch(
    "/evaluation-sets/{set_id}",
    response_model=EvaluationSetOut,
    response_model_by_alias=True,
)
async def update_evaluation_set(
    set_id: uuid.UUID,
    payload: EvaluationSetPatch,
    store: SqlStore = Depends(get_sql_store),
):
    updated = store.evaluation.update_set(
        set_id, name=payload.name, description=payload.description
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Evaluation set not found")
    return set_to_out(service.hydrate_set(store, updated))


@router.post(
    "/evaluation-sets/{set_id}/duplicate",
    response_model=EvaluationSetOut,
    response_model_by_alias=True,
)
async def duplicate_evaluation_set(
    set_id: uuid.UUID,
    name: str | None = Query(None),
    store: SqlStore = Depends(get_sql_store),
):
    try:
        return set_to_out(service.duplicate_set(store, set_id, name=name))
    except service.EvaluationError as exc:
        raise _handle(exc)


@router.delete("/evaluation-sets/{set_id}")
async def delete_evaluation_set(
    set_id: uuid.UUID,
    force: bool = Query(False),
    store: SqlStore = Depends(get_sql_store),
):
    try:
        service.delete_set(store, set_id, force=force)
    except service.EvaluationError as exc:
        raise _handle(exc)
    return {"status": "deleted"}


@router.get(
    "/evaluation-sets/{set_id}/staleness",
    response_model=StalenessOut,
    response_model_by_alias=True,
)
async def get_staleness(set_id: uuid.UUID, store: SqlStore = Depends(get_sql_store)):
    """Corpus pin + per-judgment integrity check driving the review UI."""
    try:
        report = service.staleness_report(store, set_id)
    except service.EvaluationError as exc:
        raise _handle(exc)
    return StalenessOut(
        corpus_state=str(report.corpus_state),
        pinned_fingerprint=report.pinned_fingerprint,
        current_fingerprint=report.current_fingerprint,
        total_judgments=report.total_judgments,
        stale_judgments=report.stale_judgments,
        is_runnable=report.is_runnable,
    )


@router.post(
    "/evaluation-sets/{set_id}/repin",
    response_model=EvaluationSetOut,
    response_model_by_alias=True,
)
async def repin_evaluation_set(
    set_id: uuid.UUID, store: SqlStore = Depends(get_sql_store)
):
    """Accept the current corpus as this set's reference, after human review."""
    try:
        return set_to_out(service.repin_corpus(store, set_id))
    except service.EvaluationError as exc:
        raise _handle(exc)


# --------------------------------------------------------------------------- #
# Cases and judgments                                                          #
# --------------------------------------------------------------------------- #


@router.get("/evaluation-sets/{set_id}/pipelines")
async def list_compatible_pipelines(
    set_id: uuid.UUID, store: SqlStore = Depends(get_sql_store)
):
    """Pipelines that may participate in a run for this set.

    The compatibility rule (same prepared Dataset, completed) is evaluated
    server-side and exposed as a list, rather than reimplemented in the UI.
    Duplicating it client-side would let the two drift, and the UI copy would
    inevitably become the one users trust.
    """
    try:
        evaluation_set = service.get_set(store, set_id)
    except service.EvaluationError as exc:
        raise _handle(exc)

    compatible = []
    for run in store.pipeline_runs.list_recent(limit=200):
        raw_dataset_id = (run.dataset or {}).get("id")
        try:
            run_dataset_id = uuid.UUID(str(raw_dataset_id))
        except (ValueError, TypeError):
            continue
        if run_dataset_id != evaluation_set.dataset_id:
            continue
        compatible.append(
            {
                "id": str(run.id),
                "name": run.name or str(run.id),
                "status": run.status,
                # Only completed pipelines have a fully populated index; the UI
                # shows the rest greyed out rather than hiding them, so a user
                # who expected a pipeline to be there understands why it isn't.
                "selectable": run.status == "completed",
            }
        )
    return {"pipelines": compatible}


@router.get(
    "/evaluation-sets/{set_id}/cases",
    response_model=list[CaseOut],
    response_model_by_alias=True,
)
async def list_evaluation_cases(
    set_id: uuid.UUID, store: SqlStore = Depends(get_sql_store)
):
    return [case_to_out(c) for c in service.list_cases(store, set_id)]


@router.post(
    "/evaluation-sets/{set_id}/cases",
    response_model=CaseOut,
    response_model_by_alias=True,
)
async def create_evaluation_case(
    set_id: uuid.UUID, payload: CaseIn, store: SqlStore = Depends(get_sql_store)
):
    try:
        created = service.add_case(
            store,
            set_id,
            query_id=payload.query_id,
            query_text=payload.query_text,
            query_label=payload.query_label,
            notes=payload.notes,
        )
    except service.EvaluationError as exc:
        raise _handle(exc)
    return case_to_out(created)


@router.patch(
    "/evaluation-cases/{case_id}", response_model=CaseOut, response_model_by_alias=True
)
async def patch_evaluation_case(
    case_id: uuid.UUID, payload: CasePatch, store: SqlStore = Depends(get_sql_store)
):
    try:
        updated = service.update_case(
            store,
            case_id,
            no_relevant_passage=payload.no_relevant_passage,
            notes=payload.notes,
        )
    except service.EvaluationError as exc:
        raise _handle(exc)
    return case_to_out(updated)


@router.delete("/evaluation-cases/{case_id}")
async def delete_evaluation_case(
    case_id: uuid.UUID, store: SqlStore = Depends(get_sql_store)
):
    try:
        service.delete_case(store, case_id)
    except service.EvaluationError as exc:
        raise _handle(exc)
    return {"status": "deleted"}


@router.post(
    "/evaluation-cases/{case_id}/judgments",
    response_model=JudgmentOut,
    response_model_by_alias=True,
)
async def create_judgment(
    case_id: uuid.UUID, payload: JudgmentIn, store: SqlStore = Depends(get_sql_store)
):
    """Mark a canonical document span as a graded relevant passage."""
    try:
        created = service.add_judgment(
            store,
            case_id,
            document_id=payload.document_id,
            start_offset=payload.start_offset,
            end_offset=payload.end_offset,
            grade=payload.grade,
            note=payload.note,
            structural_path=payload.structural_path,
            expected_quote=payload.expected_quote,
        )
    except service.EvaluationError as exc:
        raise _handle(exc)
    return judgment_to_out(created)


@router.patch(
    "/judgments/{judgment_id}",
    response_model=JudgmentOut,
    response_model_by_alias=True,
)
async def patch_judgment(
    judgment_id: uuid.UUID,
    payload: JudgmentPatch,
    store: SqlStore = Depends(get_sql_store),
):
    try:
        updated = service.update_judgment(
            store, judgment_id, grade=payload.grade, note=payload.note
        )
    except service.EvaluationError as exc:
        raise _handle(exc)
    return judgment_to_out(updated)


@router.delete("/judgments/{judgment_id}")
async def delete_judgment(
    judgment_id: uuid.UUID, store: SqlStore = Depends(get_sql_store)
):
    try:
        service.delete_judgment(store, judgment_id)
    except service.EvaluationError as exc:
        raise _handle(exc)
    return {"status": "deleted"}


# --------------------------------------------------------------------------- #
# Runs                                                                         #
# --------------------------------------------------------------------------- #


def _policy_from(payload: RunRequest) -> MatchPolicy:
    default = MatchPolicy()
    try:
        mode = MatchMode(payload.match_mode) if payload.match_mode else default.mode
    except ValueError:
        raise HTTPException(status_code=400, detail="Unknown match mode")
    coverage = (
        payload.min_coverage
        if payload.min_coverage is not None
        else default.min_coverage
    )
    if not 0.0 < coverage <= 1.0:
        raise HTTPException(
            status_code=400, detail="minCoverage must be between 0 and 1"
        )
    return MatchPolicy(mode=mode, min_coverage=coverage)


@router.post(
    "/evaluation-sets/{set_id}/runs",
    response_model=RunOut,
    response_model_by_alias=True,
)
async def create_evaluation_run(
    set_id: uuid.UUID,
    payload: RunRequest,
    store: SqlStore = Depends(get_sql_store),
    qdrant: QdrantClient = Depends(get_qdrant_client),
):
    """Execute every annotated case against the selected pipelines."""
    k_values = tuple(payload.k_values) if payload.k_values else DEFAULT_K_VALUES
    try:
        run = await execute_run(
            store,
            qdrant,
            set_id=set_id,
            pipeline_ids=payload.pipeline_ids,
            search_config=payload.search_config,
            policy=_policy_from(payload),
            k_values=k_values,
        )
    except service.EvaluationError as exc:
        raise _handle(exc)
    return run_to_out(run)


_run_page = page_params(
    sortable=("status", "createdAt", "startedAt", "completedAt"),
    default_sort="createdAt",
)


@router.get(
    "/evaluation-sets/{set_id}/runs",
    response_model=Page[RunOut],
    response_model_by_alias=True,
)
async def list_evaluation_runs(
    set_id: uuid.UUID,
    params: PageParams = Depends(_run_page),
    store: SqlStore = Depends(get_sql_store),
) -> Page[RunOut]:
    """Run summaries for a set (without per-query results, which are large)."""
    runs, total = store.evaluation.page_runs(
        limit=params.limit,
        offset=params.offset,
        q=params.q,
        sort=params.sort,
        descending=params.descending,
        set_id=set_id,
    )
    return Page.of([run_to_out(r, include_results=False) for r in runs], total, params)


@router.get(
    "/evaluation-runs/{run_id}", response_model=RunOut, response_model_by_alias=True
)
async def get_evaluation_run(
    run_id: uuid.UUID, store: SqlStore = Depends(get_sql_store)
):
    """One run with its full per-query results and match explanations."""
    run = store.evaluation.get_run(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Evaluation run not found")
    run.results = store.evaluation.list_run_results(run_id)
    return run_to_out(run)


@router.delete("/evaluation-runs/{run_id}")
async def delete_evaluation_run(
    run_id: uuid.UUID, store: SqlStore = Depends(get_sql_store)
):
    if not store.evaluation.delete_run(run_id):
        raise HTTPException(status_code=404, detail="Evaluation run not found")
    return {"status": "deleted"}


# --------------------------------------------------------------------------- #
# Candidate-assisted annotation                                                #
# --------------------------------------------------------------------------- #


@router.post("/evaluation-sets/{set_id}/candidates")
async def get_candidates(
    set_id: uuid.UUID,
    payload: CandidateRequest,
    store: SqlStore = Depends(get_sql_store),
    qdrant: QdrantClient = Depends(get_qdrant_client),
):
    """Pool pipeline results as annotation suggestions.

    Returns canonical document spans, never chunk references — what the user
    marks is stored against the Dataset document, so the resulting ground truth
    carries no dependence on the pipeline that suggested it.
    """
    try:
        candidates = await suggest_candidates(
            store,
            qdrant,
            set_id=set_id,
            query_text=payload.query_text,
            pipeline_ids=payload.pipeline_ids,
            search_config=payload.search_config,
        )
    except service.EvaluationError as exc:
        raise _handle(exc)
    return {"candidates": candidates}
