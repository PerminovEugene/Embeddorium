"""Distribution-Based Score Fusion (DBSF).

Each retriever's scores are standardised to zero mean / unit variance (a
z-score), which puts two incomparable score distributions (dense cosine vs BM25)
on the same footing, then summed per item. Unlike RRF this keeps the *shape* of
each retriever's score distribution rather than collapsing it to rank position,
so a retriever that is very confident about its top hit carries that confidence
through. No tunable parameters — the normalisation is the whole method.
"""

from __future__ import annotations

from backend.server.search.service.fusion import (
    FusedList,
    RankedList,
    _normalized_maps,
    _sorted_fused,
    normalize_zscore,
    register,
)


@register("dbsf")
def dbsf_fuse(ranked_lists: list[RankedList], params: dict) -> FusedList:
    """Sum z-score-normalised retriever scores per item."""
    maps = _normalized_maps(ranked_lists, normalize_zscore)
    scores: dict[str, float] = {}
    for normed in maps:
        for item_id, value in normed.items():
            scores[item_id] = scores.get(item_id, 0.0) + value
    return _sorted_fused(scores)
