"""Vector-DB search for the matcher API.

Unlike ``/compare`` (which scores the user's source texts against the user's
own candidate texts), ``/search`` treats each source text as a *query* against
a RAG collection already populated by the ingestion pipeline.

The caller selects a *pipeline run* (``runId``) rather than a raw collection +
model: the run records both the Qdrant collection it populated and the
embedding provider/model it was built with, so we read those straight off it.
That guarantees the query is embedded with the same model the collection was
indexed with (matching dimensions), with no chance of the user mismatching them.

The retrieval *behaviour* is chosen per request via a **staged pipeline
configuration** (``service/config.py``): retrieval -> fusion -> reranking ->
output. ``configuration`` may be the nested new shape or the legacy flat
``searchMethod``/``topK`` shape (migrated transparently). Each query is run
through the stages by ``service/execute.py``, which also captures a per-stage
snapshot so the Search Lab can compare how fusion/reranking reshape the ranking.

This module is the thin orchestrator: it parses/validates the config, loads the
run, prepares the shared dense inputs (embedding model + Qdrant store), then
executes each query and persists its final results plus stage snapshot.
"""

from __future__ import annotations

import logging

from fastapi import HTTPException
from qdrant_client import QdrantClient

from backend.plugins.provider_types.registry import resolve_embed_target
from backend.server.compare.embedder import get_embeddings
from backend.server.pipeline.runs import get_pipeline_run
from backend.server.search.service.config import (
    SearchConfigError,
    SearchPipelineConfig,
    parse_config,
)
from backend.server.search.service.execute import run_query_pipeline
from backend.server.search.service.hybrid import fuse_candidates, hybrid_retrieve
from backend.server.search.service.keyword import keyword_search
from backend.server.search.service.params import (
    DEFAULT_TOP_K,
    parse_reranker_top_k,
    parse_strategy,
    parse_top_k,
)
from backend.server.search.service.reranker import (
    RerankerSelection,
    rerank_results,
    resolve_reranker_selection,
)
from backend.server.search.service.rrf import RRF_K, reciprocal_rank_fusion
from backend.server.search.service.semantic import semantic_search
from backend.shared.models import Search, SearchQuery
from backend.shared.storage.sql.sql_store import SqlStore
from backend.shared.storage.vector.vector_store import VectorStore

__all__ = [
    "DEFAULT_TOP_K",
    "RRF_K",
    "SearchPipelineConfig",
    "fuse_candidates",
    "get_embeddings",
    "get_pipeline_run",
    "hybrid_retrieve",
    "keyword_search",
    "parse_config",
    "parse_reranker_top_k",
    "parse_strategy",
    "parse_top_k",
    "reciprocal_rank_fusion",
    "rerank_results",
    "resolve_reranker_selection",
    "run_query_pipeline",
    "search_db",
    "semantic_search",
]


async def search_db(store_sql: SqlStore, qdrant: QdrantClient, request) -> dict:
    run_id = request.configuration.get("runId")
    if not run_id:
        raise HTTPException(status_code=400, detail="No pipeline run selected")

    try:
        cfg = parse_config(request.configuration)
    except SearchConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    # Reranking is an independent stage now (any retrieval mode). Resolve and
    # hard-validate the provider up front so a bad selection is a 400 rather
    # than a mid-search failure; the model load/predict still degrades
    # gracefully at call time (see service/reranker.py).
    reranker_selection: RerankerSelection | None = None
    if cfg.reranking.enabled:
        try:
            reranker_selection = resolve_reranker_selection(
                store_sql, cfg.reranking.provider_id
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    run = get_pipeline_run(store_sql, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Unknown pipeline run")

    # A single Qdrant collection can hold vectors from several pipeline runs, so
    # every query is scoped to the selected run's id (written to each vector's
    # payload by embed_chunks; the BM25 half is scoped the same way).
    pipeline_id = str(run.id)
    dataset_name = run.dataset.get("name", "")

    queries = request.source.inputs

    # Only modes that read dense vectors need an embedding model, the Qdrant
    # collection and the query embeddings. The keyword-only path skips all of
    # that — it never touches Ollama or Qdrant.
    needs_dense = cfg.retrieval.mode in ("vector", "hybrid")
    store: VectorStore | None = None
    query_embeddings: list | None = None

    if needs_dense:
        # Provider, collection and embedding model all come from the run's saved
        # launch configuration — never from user input — so a query is always
        # embedded the same way the collection was.
        actor_cfg = run.actor_configs
        vector_store_cfg = actor_cfg.get("vector_store", {})
        provider_snap = actor_cfg.get("embed_chunks", {}).get("provider", {})

        collection = vector_store_cfg.get("collection", "")
        configured_type = provider_snap.get("provider_type", "")
        configured_model_type = provider_snap.get("model_type") or "embedding"
        provider_values = provider_snap.get("config") or provider_snap
        target = resolve_embed_target(
            configured_type, configured_model_type, provider_values
        )

        logging.info(
            "DB search: run=%s mode=%s collection=%s provider=%s model=%s "
            "pipeline=%s queries=%d result_limit=%d",
            run_id,
            cfg.retrieval.mode,
            collection,
            target.provider,
            target.model,
            pipeline_id,
            len(queries),
            cfg.output.result_limit,
        )

        query_embeddings = await get_embeddings(
            configured_type,
            configured_model_type,
            provider_values,
            [q.text for q in queries],
        )
        store = VectorStore(collection=collection, client=qdrant)
    else:
        logging.info(
            "DB search: run=%s mode=%s pipeline=%s queries=%d result_limit=%d",
            run_id,
            cfg.retrieval.mode,
            pipeline_id,
            len(queries),
            cfg.output.result_limit,
        )

    # "Save run to Search Lab" — when off, the run is executed and returned but
    # not persisted to history/comparison. Defaults on (legacy behaviour).
    save_results = request.configuration.get("saveResults", True)

    results: list[dict] = []
    stages_by_source: dict[str, dict] = {}
    # Persisted execution id per query, so the UI can send the user straight
    # from a just-run search into Inspect without hunting for it in history.
    search_ids: dict[str, str] = {}
    for index, query in enumerate(queries):
        embedding = query_embeddings[index] if query_embeddings is not None else None

        final, stages = await run_query_pipeline(
            cfg,
            store_sql=store_sql,
            store=store,
            query=query,
            embedding=embedding,
            pipeline_id=pipeline_id,
            dataset_name=dataset_name,
            reranker_selection=reranker_selection,
        )

        results.extend(final)
        stages_by_source[query.id] = stages
        if save_results:
            saved = _persist_search(store_sql, query, run.id, cfg, final, stages)
            if saved is not None and saved.id is not None:
                search_ids[query.id] = str(saved.id)

    return {
        "status": "success",
        "results": results,
        "stages": stages_by_source,
        "searchIds": search_ids,
    }


def _resolve_query(store_sql: SqlStore, query) -> SearchQuery | None:
    """Resolve the request's query item to the ``SearchQuery`` row to reference.

    Three paths, matching the three ways a user can search (see ``TextItem``):

    1. ``queryId`` given — execute that existing saved query.
    2. ``saveQuery`` true — create a saved query inline, reusing an existing
       saved one with identical text so repeatedly saving the same question does
       not litter the picker with duplicates.
    3. neither — record an unsaved row. History keeps working exactly as it did
       before Search Queries existed, without polluting the saved library.

    Returns ``None`` only if persistence fails; the caller still records the
    execution, because a search's history must not depend on query bookkeeping.
    """
    query_id = getattr(query, "query_id", None)
    if query_id is not None:
        existing = store_sql.search_queries.get(query_id)
        if existing is not None:
            return existing
        # A query deleted between page load and search: fall through and record
        # the execution as ad-hoc rather than failing the user's search.

    if getattr(query, "save_query", False):
        existing = store_sql.search_queries.find_saved_by_text(query.text)
        if existing is not None:
            return existing
        return store_sql.search_queries.create(
            SearchQuery(
                text=query.text,
                label=getattr(query, "query_label", None),
                is_saved=True,
            )
        )

    return store_sql.search_queries.create(SearchQuery(text=query.text, is_saved=False))


def _persist_search(
    store_sql: SqlStore,
    query,
    pipeline_id,
    cfg: SearchPipelineConfig,
    final_results: list[dict],
    stages: dict,
) -> Search | None:
    """Save one query execution: query reference, text snapshot, effective
    config, final results and the per-stage snapshot. Returns the saved row (or
    ``None`` when persistence failed) so the caller can hand its id to the UI.

    ``query_text`` is an immutable snapshot of what was executed, so a Search
    Query can be renamed/deleted later without rewriting history.

    ``search_config`` stores the full effective stage-based config *plus*
    ``search_method``/``top_n`` mirrored flat so the older history summaries
    keep rendering. ``stages`` stores the per-retriever/fused/reranked/final
    rankings the Search Lab compares.

    Best-effort: a persistence failure must never break search for the user.
    """
    try:
        search_query = _resolve_query(store_sql, query)
        search_config = cfg.model_dump(by_alias=True)
        # Mirror the two flat fields the history summary still reads.
        search_config["search_method"] = cfg.retrieval.mode
        search_config["top_n"] = cfg.output.result_limit
        return store_sql.searches.create(
            Search(
                pipeline_id=pipeline_id,
                query_id=search_query.id if search_query else None,
                query_text=query.text,
                search_config=search_config,
                results=final_results,
                stages=stages,
            )
        )
    except Exception:
        logging.exception(
            "Failed to persist search query/results for pipeline=%s", pipeline_id
        )
        return None
