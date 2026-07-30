"""Run one query through the staged search pipeline.

The pipeline is retrieval -> (fusion) -> (reranking) -> output. This module
executes those stages for a single query and returns both the final results and
a **stage snapshot** — the ranking each stage produced plus its latency — so the
result can be persisted and the Search Lab can compare how fusion and reranking
reshape the ranking.

The snapshot shape (mirrored to the wire and to the ``searches.stages`` column):

    {
      "mode": "hybrid",
      "retrieval": {"vector": [...hits], "keyword": [...hits]},
      "fusion":    {"strategy": "rrf", "results": [...hits]},   # hybrid only
      "reranking": {"enabled": true, "degraded": false,
                    "results": [...hits]},                      # if enabled
      "final":     [...hits],
      "meta":      {"latencyMs": {...}, "counts": {...}},
    }

Inactive stages are omitted (no ``fusion`` for non-hybrid, no ``reranking`` when
disabled) so the snapshot reflects the *effective* pipeline.

``reranking.degraded`` records whether the cross-encoder actually scored the
pool. Reranking falls back to its input ordering when the model is unreachable
(see ``service/reranker.py``), which produces a snapshot identical to the stage
before it — so without this flag a broken reranker is indistinguishable from one
that simply agreed with fusion, and the Search Lab would plot a stage that never
ran. When degraded, ``reranking.error`` carries the reason.
"""

from __future__ import annotations

import time

from backend.server.search.service.config import SearchPipelineConfig
from backend.server.search.service.hybrid import fuse_candidates, hybrid_retrieve
from backend.server.search.service.keyword import keyword_search
from backend.server.search.service.reranker import RerankerSelection, rerank_results
from backend.server.search.service.semantic import semantic_search
from backend.shared.storage.sql.sql_store import SqlStore
from backend.shared.storage.vector.vector_store import VectorStore


async def run_query_pipeline(
    cfg: SearchPipelineConfig,
    *,
    store_sql: SqlStore,
    store: VectorStore | None,
    query,
    embedding: list | None,
    pipeline_id: str,
    dataset_name: str,
    reranker_selection: RerankerSelection | None,
) -> tuple[list[dict], dict]:
    """Execute the pipeline for one query; return ``(final_results, stages)``."""
    mode = cfg.retrieval.mode
    latency: dict[str, float] = {}
    stages: dict = {"mode": mode}

    # ---- retrieval -------------------------------------------------------- #
    started = time.perf_counter()
    retrieval_snapshot: dict = {}
    if mode == "hybrid":
        vector_hits, keyword_hits = hybrid_retrieve(
            store_sql,
            store,
            query,
            embedding,
            cfg.retrieval.vector.candidate_limit,
            cfg.retrieval.keyword.candidate_limit,
            pipeline_id,
            dataset_name,
        )
        retrieval_snapshot = {"vector": vector_hits, "keyword": keyword_hits}
        pool = None  # filled by fusion below
    elif mode == "keyword":
        keyword_hits = keyword_search(
            store_sql,
            query,
            cfg.retrieval.keyword.candidate_limit,
            pipeline_id,
            dataset_name,
        )
        retrieval_snapshot = {"keyword": keyword_hits}
        pool = keyword_hits
    else:  # vector
        vector_hits = semantic_search(
            store_sql,
            store,
            query,
            embedding,
            cfg.retrieval.vector.candidate_limit,
            pipeline_id,
            dataset_name,
        )
        retrieval_snapshot = {"vector": vector_hits}
        pool = vector_hits
    latency["retrieval"] = _ms_since(started)
    stages["retrieval"] = retrieval_snapshot

    # ---- fusion (hybrid only) -------------------------------------------- #
    if mode == "hybrid":
        started = time.perf_counter()
        pool = fuse_candidates(
            vector_hits,
            keyword_hits,
            strategy=cfg.fusion.strategy,
            parameters=cfg.fusion.parameters.model_dump(by_alias=True),
            pool_limit=cfg.fusion.candidate_limit,
        )
        latency["fusion"] = _ms_since(started)
        stages["fusion"] = {"strategy": cfg.fusion.strategy, "results": pool}

    # ---- reranking (optional, any mode) ---------------------------------- #
    result_limit = cfg.output.result_limit
    if reranker_selection is not None:
        started = time.perf_counter()
        outcome = await rerank_results(reranker_selection, query, pool, result_limit)
        latency["reranking"] = _ms_since(started)
        stages["reranking"] = {
            "enabled": True,
            "degraded": outcome.degraded,
            "results": outcome.results,
        }
        if outcome.error:
            stages["reranking"]["error"] = outcome.error
        final = outcome.results
    else:
        # No reranker: the active pool ranking is truncated directly.
        final = pool[:result_limit]

    stages["final"] = final
    stages["meta"] = {
        "latencyMs": {k: round(v, 2) for k, v in latency.items()},
        "counts": _stage_counts(stages),
    }
    return final, stages


def _ms_since(started: float) -> float:
    return (time.perf_counter() - started) * 1000.0


def _stage_counts(stages: dict) -> dict:
    """Candidate counts per stage, for the compact execution-plan display."""
    counts: dict = {}
    retrieval = stages.get("retrieval", {})
    if "vector" in retrieval:
        counts["vector"] = len(retrieval["vector"])
    if "keyword" in retrieval:
        counts["keyword"] = len(retrieval["keyword"])
    if "fusion" in stages:
        counts["fusion"] = len(stages["fusion"]["results"])
    if "reranking" in stages:
        counts["reranking"] = len(stages["reranking"]["results"])
    counts["final"] = len(stages.get("final", []))
    return counts
