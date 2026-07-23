"""Union-Only "fusion".

Merges and deduplicates the retriever candidates without applying any
cross-retriever ranking algorithm: an item's position is its best (lowest) rank
across the lists it appears in. Because the two retrievers' ranks are not
comparable, the resulting order has no meaningful cross-retriever relevance — so
Union-Only is intended for pipelines where a reranker determines the final
order. The UI warns when it is used without a reranker.

The fused "score" is a positional proxy (``1 / (1 + best_rank)``) purely to give
the downstream pipeline a stable, deterministic ordering; it is not a relevance
score.
"""

from __future__ import annotations

from backend.server.search.service.fusion import FusedList, RankedList, register


@register("union")
def union_fuse(ranked_lists: list[RankedList], params: dict) -> FusedList:
    """Deduplicate by id, ordering by best rank across the retrievers."""
    best_rank: dict[str, int] = {}
    for ranked in ranked_lists:
        for rank, (item_id, _) in enumerate(ranked):
            if item_id not in best_rank or rank < best_rank[item_id]:
                best_rank[item_id] = rank
    # Order by best rank, ties broken by id for determinism.
    ordered = sorted(best_rank.items(), key=lambda kv: (kv[1], kv[0]))
    return [(item_id, 1.0 / (1 + rank)) for item_id, rank in ordered]
