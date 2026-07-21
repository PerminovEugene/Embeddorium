"""Evaluation Run execution and candidate-assisted annotation.

Both features here go through ``search_db`` — the exact function that serves
interactive ``/search``. This is not incidental reuse: a benchmark that scored a
*separate* retrieval implementation would measure that implementation, not the
one users actually query. Query embedding, strategy dispatch, fusion, reranking
and result shaping must all be the production ones, or the numbers are fiction.

The trade-off accepted for that guarantee is that each evaluated query also
lands in normal search history. That is a feature: an evaluation run is a real
set of searches and stays inspectable alongside every other execution.
"""

from __future__ import annotations

import logging
import time
import uuid
from dataclasses import dataclass
from typing import Iterable, Optional

from qdrant_client import QdrantClient

from backend.server.evaluation.matching import (
    ExpectedPassage,
    MatchPolicy,
    Span,
    evaluate_result,
)
from backend.server.evaluation.metrics import (
    DEFAULT_K_VALUES,
    RankedResult,
    aggregate_metrics,
    case_metrics,
)
from backend.server.evaluation.service import (
    EvaluationError,
    list_cases,
    staleness_report,
)
from backend.server.search.schemas import SearchRequest, TextGroup, TextItem
from backend.server.search.service import search_db
from backend.shared.models import (
    EvaluationCase,
    EvaluationRun,
    EvaluationRunResult,
    EvaluationRunStatus,
    RelevanceJudgment,
)
from backend.shared.storage.sql.sql_store import SqlStore


@dataclass
class PipelineSelection:
    """One pipeline chosen for a run, with the label snapshotted at run time."""

    pipeline_id: uuid.UUID
    name: str


def _dataset_id_of_run(run) -> Optional[uuid.UUID]:
    """The Dataset a pipeline run was built from, read off its snapshot."""
    raw = (run.dataset or {}).get("id")
    try:
        return uuid.UUID(str(raw))
    except (ValueError, TypeError):
        return None


def validate_pipelines(
    store: SqlStore, dataset_id: uuid.UUID, pipeline_ids: Iterable[uuid.UUID]
) -> list[PipelineSelection]:
    """Accept only completed pipelines built from *dataset_id*.

    Comparing pipelines built from different corpora is meaningless — the
    ground-truth offsets index documents that the foreign pipeline never
    indexed, so it would score 0 for reasons that have nothing to do with
    retrieval quality. Rejecting loudly is the only honest option.
    """
    selections: list[PipelineSelection] = []
    for pipeline_id in pipeline_ids:
        run = store.pipeline_runs.get(pipeline_id)
        if run is None:
            raise EvaluationError(f"Unknown pipeline {pipeline_id}", status=404)

        run_dataset_id = _dataset_id_of_run(run)
        if run_dataset_id != dataset_id:
            raise EvaluationError(
                f"Pipeline '{run.name or pipeline_id}' was built from a "
                f"different dataset and cannot be evaluated against this set.",
                status=409,
            )
        selections.append(
            PipelineSelection(pipeline_id=pipeline_id, name=run.name or "")
        )

    if not selections:
        raise EvaluationError("Select at least one pipeline to evaluate")
    return selections


def _expected_passages(judgments: list[RelevanceJudgment]) -> list[ExpectedPassage]:
    return [
        ExpectedPassage(
            judgment_id=str(judgment.id),
            document_id=str(judgment.document_id),
            start=judgment.start_offset,
            end=judgment.end_offset,
            grade=int(judgment.grade),
        )
        for judgment in judgments
    ]


def _retrieved_span(store: SqlStore, hit: dict, chunk_offsets: dict) -> Optional[Span]:
    """Resolve a search hit to a canonical document span.

    The span comes from the *chunk's* recorded canonical offsets, which index
    the same parsed text the judgments do — that shared coordinate system is
    what makes matching across differently-chunked pipelines possible at all.

    Returns ``None`` when the chunker never recorded offsets (structure-aware
    chunkers legitimately don't). ``evaluate_result`` reports that distinctly
    rather than scoring it as a retrieval miss.
    """
    chunk_id = hit.get("chunkId")
    if not chunk_id:
        return None
    offsets = chunk_offsets.get(str(chunk_id))
    if not offsets:
        return None
    document_id, start, end = offsets
    if start is None or end is None:
        return None
    return Span(document_id=str(document_id), start=int(start), end=int(end))


def _load_chunk_offsets(store: SqlStore, hits: list[dict]) -> dict:
    """Batch-load canonical offsets for every hit's chunk (one round-trip)."""
    chunk_ids: list[uuid.UUID] = []
    for hit in hits:
        raw = hit.get("chunkId")
        if not raw:
            continue
        try:
            chunk_ids.append(uuid.UUID(str(raw)))
        except (ValueError, TypeError):
            continue
    if not chunk_ids:
        return {}
    return {
        str(chunk.id): (chunk.document_id, chunk.start_offset, chunk.end_offset)
        for chunk in store.chunks.get_many(chunk_ids)
    }


async def _run_one_query(
    store: SqlStore,
    qdrant: QdrantClient,
    *,
    pipeline_id: uuid.UUID,
    query_text: str,
    query_id: Optional[uuid.UUID],
    search_config: dict,
) -> tuple[list[dict], float]:
    """Execute one query through the production search path; return hits + latency."""
    request = SearchRequest(
        configuration={**search_config, "runId": str(pipeline_id)},
        source=TextGroup(
            inputs=[
                TextItem(
                    id=str(query_id) if query_id else "eval",
                    text=query_text,
                    # Reference the reusable query so the resulting execution is
                    # attributable, but never flip it to saved from here — an
                    # evaluation run must not mutate the query library.
                    query_id=query_id,
                )
            ]
        ),
    )
    started = time.perf_counter()
    response = await search_db(store, qdrant, request)
    latency_ms = (time.perf_counter() - started) * 1000
    return list(response.get("results") or []), latency_ms


def _score_case(
    store: SqlStore,
    case: EvaluationCase,
    hits: list[dict],
    policy: MatchPolicy,
    k_values: tuple[int, ...],
) -> tuple[list[dict], dict]:
    """Annotate each hit with its match decision and compute per-query metrics."""
    expected = _expected_passages(case.judgments)
    chunk_offsets = _load_chunk_offsets(store, hits)

    annotated: list[dict] = []
    ranked: list[RankedResult] = []
    # One entry per rank (None where offsets are absent) so the K cutoff in
    # case_metrics lines up with the ranked results.
    spans_in_rank_order: list[Optional[tuple[str, int, int]]] = []

    for index, hit in enumerate(hits, start=1):
        span = _retrieved_span(store, hit, chunk_offsets)
        decision = evaluate_result(span, expected, policy)
        ranked.append(RankedResult(rank=index, decision=decision))
        spans_in_rank_order.append(
            (span.document_id, span.start, span.end) if span else None
        )

        annotated.append(
            {
                **hit,
                "rank": index,
                # Chunk boundaries are surfaced so the UI can show *where* a
                # pipeline landed relative to the expected passage — the
                # difference between "wrong section" and "bad chunking".
                "startOffset": span.start if span else None,
                "endOffset": span.end if span else None,
                "match": decision.to_dict(),
            }
        )

    metrics = case_metrics(ranked, expected, spans_in_rank_order, k_values)
    return annotated, metrics


async def execute_run(
    store: SqlStore,
    qdrant: QdrantClient,
    *,
    set_id: uuid.UUID,
    pipeline_ids: list[uuid.UUID],
    search_config: dict,
    policy: MatchPolicy | None = None,
    k_values: tuple[int, ...] = DEFAULT_K_VALUES,
) -> EvaluationRun:
    """Run every annotated case in a set against every selected pipeline.

    Refuses to start when any judgment is stale. Silently scoring ground truth
    whose offsets no longer designate the annotated text would produce
    confident, wrong numbers — the single worst outcome for an evaluation tool,
    because nothing about the output would look suspicious.
    """
    evaluation_set = store.evaluation.get_set(set_id)
    if evaluation_set is None:
        raise EvaluationError("Evaluation set not found", status=404)

    report = staleness_report(store, set_id)
    if not report.is_runnable:
        raise EvaluationError(
            f"{len(report.stale_judgments)} judgment(s) no longer match the "
            f"dataset text. Review them before running this evaluation.",
            status=409,
        )

    selections = validate_pipelines(store, evaluation_set.dataset_id, pipeline_ids)
    policy = policy or MatchPolicy()

    cases = [case for case in list_cases(store, set_id) if case.is_annotated]
    if not cases:
        raise EvaluationError(
            "This evaluation set has no annotated cases yet", status=409
        )

    run = store.evaluation.create_run(
        EvaluationRun(
            evaluation_set_id=set_id,
            dataset_id=evaluation_set.dataset_id,
            corpus_generation=evaluation_set.corpus_generation,
            corpus_fingerprint=evaluation_set.corpus_fingerprint,
            status=EvaluationRunStatus.RUNNING,
            # The immutable execution snapshot. Everything needed to reproduce
            # and interpret this run later, independent of what the set, the
            # queries or the pipelines look like by then.
            config={
                "pipelines": [
                    {"id": str(s.pipeline_id), "name": s.name} for s in selections
                ],
                "searchConfig": dict(search_config),
                "matchPolicy": policy.to_dict(),
                "kValues": list(k_values),
                "caseCount": len(cases),
                "corpusFingerprint": evaluation_set.corpus_fingerprint,
            },
        )
    )
    store.evaluation.update_run_status(
        run.id, status=str(EvaluationRunStatus.RUNNING), started=True
    )

    results: list[EvaluationRunResult] = []
    per_pipeline_case_metrics: dict[str, list[dict]] = {}
    failures = 0

    for selection in selections:
        bucket = per_pipeline_case_metrics.setdefault(str(selection.pipeline_id), [])
        for case in cases:
            try:
                hits, latency_ms = await _run_one_query(
                    store,
                    qdrant,
                    pipeline_id=selection.pipeline_id,
                    query_text=case.query_text,
                    query_id=case.query_id,
                    search_config=search_config,
                )
            except Exception as exc:
                # One failing query must not abandon the whole run: partial
                # results with an explicit failure count are far more useful
                # than nothing, and the failure is reported, never averaged in.
                failures += 1
                logging.exception(
                    "Evaluation query failed (run=%s pipeline=%s case=%s)",
                    run.id,
                    selection.pipeline_id,
                    case.id,
                )
                results.append(
                    EvaluationRunResult(
                        run_id=run.id,
                        pipeline_id=selection.pipeline_id,
                        pipeline_name=selection.name,
                        case_id=case.id,
                        query_id=case.query_id,
                        query_text=case.query_text,
                        error=str(exc),
                    )
                )
                continue

            annotated, metrics = _score_case(store, case, hits, policy, k_values)
            bucket.append(metrics)
            results.append(
                EvaluationRunResult(
                    run_id=run.id,
                    pipeline_id=selection.pipeline_id,
                    pipeline_name=selection.name,
                    case_id=case.id,
                    query_id=case.query_id,
                    query_text=case.query_text,
                    results=annotated,
                    metrics=metrics,
                    latency_ms=latency_ms,
                    result_count=len(annotated),
                )
            )

    store.evaluation.add_run_results(results)

    # Latency is aggregated and reported *beside* the quality metrics, never
    # folded into them: a fast pipeline that retrieves the wrong passages is not
    # a good pipeline, and a single blended score would hide that.
    aggregates: dict = {}
    for selection in selections:
        key = str(selection.pipeline_id)
        pipeline_results = [r for r in results if str(r.pipeline_id) == key]
        latencies = [r.latency_ms for r in pipeline_results if r.latency_ms]
        aggregates[key] = {
            "pipelineName": selection.name,
            **aggregate_metrics(per_pipeline_case_metrics.get(key, [])),
            "operational": {
                "meanLatencyMs": (sum(latencies) / len(latencies)) if latencies else 0,
                "maxLatencyMs": max(latencies) if latencies else 0,
                "meanResultCount": (
                    sum(r.result_count for r in pipeline_results)
                    / len(pipeline_results)
                )
                if pipeline_results
                else 0,
                "failedQueryCount": sum(1 for r in pipeline_results if r.error),
            },
        }

    completed = store.evaluation.update_run_status(
        run.id,
        status=str(
            EvaluationRunStatus.COMPLETED
            if failures < len(cases) * len(selections)
            else EvaluationRunStatus.FAILED
        ),
        metrics=aggregates,
        completed=True,
    )
    completed.results = store.evaluation.list_run_results(run.id)
    return completed


async def suggest_candidates(
    store: SqlStore,
    qdrant: QdrantClient,
    *,
    set_id: uuid.UUID,
    query_text: str,
    pipeline_ids: list[uuid.UUID],
    search_config: dict,
) -> list[dict]:
    """Pool top results from existing pipelines as *annotation suggestions*.

    Purely an aid for finding passages the user would otherwise have to hunt
    for by hand. What comes back is deliberately expressed as **canonical
    document spans**, not chunk references: the annotation the user then creates
    is stored against the Dataset document, so the resulting ground truth is
    identical to what manual browsing would have produced and carries no
    dependence on whichever pipeline happened to surface it.

    A pipeline used for suggestions is therefore not recorded on the Evaluation
    Set at all — it is scaffolding, discarded once the passage is marked.
    """
    evaluation_set = store.evaluation.get_set(set_id)
    if evaluation_set is None:
        raise EvaluationError("Evaluation set not found", status=404)

    selections = validate_pipelines(store, evaluation_set.dataset_id, pipeline_ids)

    pooled: dict[str, dict] = {}
    for selection in selections:
        try:
            hits, _ = await _run_one_query(
                store,
                qdrant,
                pipeline_id=selection.pipeline_id,
                query_text=query_text,
                query_id=None,
                search_config=search_config,
            )
        except Exception:
            logging.exception(
                "Candidate suggestion failed for pipeline=%s", selection.pipeline_id
            )
            continue

        chunk_offsets = _load_chunk_offsets(store, hits)
        for rank, hit in enumerate(hits, start=1):
            span = _retrieved_span(store, hit, chunk_offsets)
            if span is None:
                # Without canonical offsets the user cannot convert this into a
                # judgment, so it is not a usable suggestion.
                continue
            key = f"{span.document_id}:{span.start}:{span.end}"
            existing = pooled.get(key)
            if existing is None or rank < existing["bestRank"]:
                pooled[key] = {
                    "documentId": span.document_id,
                    "startOffset": span.start,
                    "endOffset": span.end,
                    "text": hit.get("chunkText") or "",
                    "sourceUrl": hit.get("sourceUrl"),
                    "score": hit.get("score"),
                    "bestRank": rank,
                    "suggestedBy": [selection.name or str(selection.pipeline_id)],
                }
            elif selection.name not in existing["suggestedBy"]:
                existing["suggestedBy"].append(
                    selection.name or str(selection.pipeline_id)
                )

    return sorted(pooled.values(), key=lambda item: item["bestRank"])
