"""Hybrid retrieval: two retrievers fused by a pluggable strategy.

Hybrid runs the dense (Qdrant) and BM25 (Postgres) retrievers independently,
then fuses their rankings. Fusion is no longer hard-wired to RRF — the strategy
is chosen per search from ``service.fusion`` — so this module is split into two
reusable steps the orchestrator drives:

* :func:`hybrid_retrieve` — run both halves and return their hydrated candidate
  lists (these become the persisted per-retriever stage snapshots, so there is
  no extra work to record them).
* :func:`fuse_candidates` — fuse those two lists with the selected strategy and
  return the fused, hydrated pool.

Both halves already hydrate their hits (semantic reads chunk text/metadata from
Postgres, BM25 returns hydrated chunks), so fusion reuses those dicts instead of
re-querying Postgres for the fused ids.
"""

from __future__ import annotations

from backend.server.search.service.fusion import fuse
from backend.server.search.service.keyword import keyword_search
from backend.server.search.service.semantic import semantic_search
from backend.shared.storage.sql.sql_store import SqlStore
from backend.shared.storage.vector.vector_store import VectorStore


def hybrid_retrieve(
    store_sql: SqlStore,
    store: VectorStore,
    query,
    embedding: list,
    vector_limit: int,
    keyword_limit: int,
    pipeline_id: str,
    dataset_name: str,
) -> tuple[list[dict], list[dict]]:
    """Run the dense and BM25 retrievers and return their hydrated candidates.

    Each retriever is fetched at its own candidate depth. The returned lists are
    the exact per-retriever rankings recorded as the retrieval stage snapshot.
    """
    vector_hits = semantic_search(
        store_sql, store, query, embedding, vector_limit, pipeline_id, dataset_name
    )
    keyword_hits = keyword_search(
        store_sql, query, keyword_limit, pipeline_id, dataset_name
    )
    return vector_hits, keyword_hits


def fuse_candidates(
    vector_hits: list[dict],
    keyword_hits: list[dict],
    *,
    strategy: str,
    parameters: dict,
    pool_limit: int,
) -> list[dict]:
    """Fuse two hydrated candidate lists into a single ranked pool.

    Builds a ``(chunk_id, score)`` ranked list per retriever with scores
    oriented so higher is better — dense similarity already is; BM25's score is
    negated at the source (see ``service/keyword.py``) so its sign is flipped
    here. The chosen strategy fuses them, the pool is cut to ``pool_limit``, and
    each fused id is rehydrated from the candidate dicts (no extra Postgres
    round-trip). Each result's ``score`` is replaced with its fused score.
    """
    vector_ranked = [
        (hit["chunkId"], float(hit["score"]))
        for hit in vector_hits
        if hit.get("chunkId") and hit.get("score") is not None
    ]
    keyword_ranked = [
        # BM25 score is negated at the source (lower is better); flip it so the
        # fusion strategies see a higher-is-better signal.
        (hit["chunkId"], -float(hit["score"]))
        for hit in keyword_hits
        if hit.get("chunkId") and hit.get("score") is not None
    ]

    fused = fuse(strategy, [vector_ranked, keyword_ranked], parameters)[:pool_limit]

    # Prefer the dense hit's hydrated dict when a chunk was found by both, but
    # either carries the same chunk text/metadata.
    by_id: dict[str, dict] = {}
    for hit in keyword_hits + vector_hits:
        chunk_id = hit.get("chunkId")
        if chunk_id:
            by_id[chunk_id] = hit

    results: list[dict] = []
    for chunk_id, fused_score in fused:
        base = by_id.get(chunk_id)
        if base is None:
            continue
        results.append({**base, "score": fused_score})
    return results
