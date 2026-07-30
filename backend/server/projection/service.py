"""Lay a query and its retrieved chunks out in 2D/3D alongside their corpus.

A search result is a ranked list, which tells you *what* was retrieved but not
*why* — whether the query landed inside a dense cluster of near-duplicates,
sat between two topics, or fell in empty space with the "best" hits merely
being the least-bad. Projecting the query and the candidate vectors into a
plane makes that legible.

Three things matter for the picture to be honest:

1. **One joint fit.** Query, results and background are reduced together in a
   single call (see ``reducers``), so their relative positions mean something.
2. **Results are never sampled away.** They are fetched by id up front; the
   background cap only ever trims context points.
3. **The background is a sample, not the truth.** ``meta.truncated`` says so
   explicitly, because a capped scroll is an arbitrary subset of the run — the
   caller must not read absence of points as absence of data.
"""

from __future__ import annotations

import logging
import time
import uuid

from fastapi import HTTPException
from qdrant_client import QdrantClient

from backend.server.compare.embedder import get_embeddings
from backend.server.pipeline.runs import get_pipeline_run, run_dense_context
from backend.server.projection.reducers import (
    REDUCERS,
    ReducerUnavailable,
    reduce_vectors,
)
from backend.server.projection.schemas import (
    ProjectionMeta,
    ProjectionPoint,
    ProjectionRequest,
    ProjectionResponse,
)
from backend.shared.storage.sql.sql_store import SqlStore
from backend.shared.storage.vector.vector_store import VectorStore

log = logging.getLogger(__name__)

# Tooltips want a recognisable snippet, not the chunk. The full text is already
# in the results table beside the plot.
LABEL_CHARS = 180


async def project(
    store_sql: SqlStore, qdrant: QdrantClient, request: ProjectionRequest
) -> ProjectionResponse:
    reducer = REDUCERS.get(request.algorithm)
    if reducer is None:
        raise HTTPException(
            status_code=400, detail=f"Unknown algorithm: {request.algorithm!r}"
        )

    run = get_pipeline_run(store_sql, request.run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Unknown pipeline run")

    dense = run_dense_context(run)
    if not dense.collection:
        raise HTTPException(
            status_code=400,
            detail="This run has no vector collection recorded, so it has "
            "nothing to project.",
        )

    store = VectorStore(collection=dense.collection, client=qdrant)
    pipeline_id = str(run.id)

    # ---- gather vectors --------------------------------------------------- #
    # Results first and by id, so the cap below can only ever cost context.
    result_records = store.fetch_vectors(_unique(request.chunk_ids))
    seen = {record["id"] for record in result_records}

    context_records: list[dict] = []
    available = len(result_records)
    if request.scope != "results" and request.background_limit > 0:
        document_ids = (
            _unique(request.document_ids) if request.scope == "documents" else None
        )
        # Over-fetch by the number of results, since the scroll will return
        # them too and they are dropped as duplicates below.
        scrolled = store.scroll_vectors(
            pipeline_id=pipeline_id,
            limit=request.background_limit + len(seen),
            document_ids=document_ids,
        )
        context_records = [r for r in scrolled if r["id"] not in seen][
            : request.background_limit
        ]
        available = (
            store.count(pipeline_id=pipeline_id)
            if request.scope == "dataset"
            else len(scrolled)
        )

    if not result_records and not context_records and not request.queries:
        raise HTTPException(
            status_code=404,
            detail="No stored vectors found for this run. The run may have been "
            "re-indexed or its collection removed.",
        )

    # ---- embed the queries into the same space ---------------------------- #
    query_vectors: list[list[float]] = []
    if request.queries:
        try:
            query_vectors = await get_embeddings(
                dense.provider_type,
                dense.model_type,
                dense.provider_config,
                [q.text for q in request.queries],
            )
        except Exception as exc:
            log.exception("Failed to embed projection queries for run=%s", run.id)
            raise HTTPException(
                status_code=502,
                detail=f"Could not embed the query with the run's model: {exc}",
            ) from exc

    chunk_records = result_records + context_records
    _guard_dimensions(query_vectors, chunk_records)

    vectors = query_vectors + [record["vector"] for record in chunk_records]
    if len(vectors) < reducer.min_points:
        raise HTTPException(
            status_code=400,
            detail=(
                f"{reducer.label} needs at least {reducer.min_points} points to "
                f"produce a layout; this selection has {len(vectors)}. Widen the "
                "scope or switch to PCA."
            ),
        )

    # ---- reduce ----------------------------------------------------------- #
    started = time.perf_counter()
    try:
        coords, algorithm_meta = reduce_vectors(
            request.algorithm, vectors, request.dimensions, request.params
        )
    except ReducerUnavailable as exc:
        raise HTTPException(status_code=501, detail=str(exc)) from exc
    except ValueError as exc:
        # Bad parameter combinations (perplexity vs point count, say) surface
        # from the algorithms as ValueError; that is user-correctable input.
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    duration_ms = (time.perf_counter() - started) * 1000.0

    labels, document_labels = _chunk_labels(store_sql, chunk_records)
    ranks = {chunk_id: rank for rank, chunk_id in enumerate(_unique(request.chunk_ids))}

    points: list[ProjectionPoint] = []
    for index, query in enumerate(request.queries):
        points.append(
            _point(
                id=f"query:{query.id}",
                kind="query",
                coord=coords[index],
                label=query.text[:LABEL_CHARS],
            )
        )
    for offset, record in enumerate(chunk_records):
        coord = coords[len(query_vectors) + offset]
        chunk_id = record.get("chunk_id") or record["id"]
        is_result = offset < len(result_records)
        document_id = _str_or_none(record.get("document_id"))
        points.append(
            _point(
                id=record["id"],
                kind="result" if is_result else "context",
                coord=coord,
                label=labels.get(str(chunk_id), ""),
                chunk_id=str(chunk_id),
                document_id=document_id,
                document_label=document_labels.get(document_id or ""),
                chunk_index=record.get("chunk_index"),
                rank=ranks.get(str(chunk_id)) if is_result else None,
            )
        )

    return ProjectionResponse(
        algorithm=request.algorithm,
        dimensions=request.dimensions,
        scope=request.scope,
        points=points,
        meta=ProjectionMeta(
            total=len(points),
            results=len(result_records),
            context=len(context_records),
            available=max(available, len(chunk_records)),
            truncated=len(context_records) >= request.background_limit > 0,
            duration_ms=round(duration_ms, 2),
            algorithm_meta=algorithm_meta,
        ),
    )


def _point(*, id: str, kind: str, coord: list[float], **rest) -> ProjectionPoint:
    return ProjectionPoint(
        id=id,
        kind=kind,
        x=coord[0],
        y=coord[1] if len(coord) > 1 else 0.0,
        z=coord[2] if len(coord) > 2 else 0.0,
        **rest,
    )


def _guard_dimensions(query_vectors: list[list[float]], records: list[dict]) -> None:
    """Reject a query embedded at a different width than the stored vectors.

    This is the mismatch ``VectorStore.create_collection`` guards at index time,
    caught here for the same reason: a run whose provider config changed under
    it would otherwise reach numpy as a ragged array and fail with an opaque
    shape error instead of an explanation.
    """
    widths = {len(v) for v in query_vectors} | {len(r["vector"]) for r in records}
    if len(widths) > 1:
        raise HTTPException(
            status_code=409,
            detail=(
                "The query embedding and the stored vectors have different "
                f"dimensions ({sorted(widths)}). The run's embedding model no "
                "longer matches the model its collection was built with."
            ),
        )


def _chunk_labels(
    store_sql: SqlStore, records: list[dict]
) -> tuple[dict[str, str], dict[str, str]]:
    """Text previews per chunk and source URLs per document, in one round-trip.

    Both come off the same read: ``chunks.get_many`` already eager-loads each
    chunk's document, so naming the documents for the plot's legend costs no
    extra query.

    Best-effort: a point with no text still plots, it just has a thinner
    tooltip and an anonymous document, and a plot must not fail because a chunk
    row was deleted.
    """
    chunk_ids = []
    for record in records:
        parsed = _as_uuid(record.get("chunk_id") or record["id"])
        if parsed:
            chunk_ids.append(parsed)
    if not chunk_ids:
        return {}, {}
    try:
        chunks = store_sql.chunks.get_many(chunk_ids)
    except Exception:
        log.exception("Failed to hydrate chunk labels for projection")
        return {}, {}

    labels: dict[str, str] = {}
    documents: dict[str, str] = {}
    for chunk in chunks:
        labels[str(chunk.id)] = " ".join((chunk.text or "").split())[:LABEL_CHARS]
        document = getattr(chunk, "document", None)
        if document is not None and document.id is not None:
            documents[str(document.id)] = document.source_url
    return labels, documents


def _unique(values: list[str]) -> list[str]:
    """De-duplicate while preserving order — order is the result ranking."""
    seen: set[str] = set()
    ordered: list[str] = []
    for value in values:
        if value and value not in seen:
            seen.add(value)
            ordered.append(value)
    return ordered


def _as_uuid(value) -> uuid.UUID | None:
    try:
        return uuid.UUID(str(value))
    except (ValueError, TypeError):
        return None


def _str_or_none(value) -> str | None:
    return str(value) if value is not None else None
