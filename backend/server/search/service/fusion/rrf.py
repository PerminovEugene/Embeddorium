"""Reciprocal Rank Fusion strategy.

A thin adapter over the standalone ``service/rrf.reciprocal_rank_fusion``
primitive (kept separate because it is also imported directly by the search
service and tests). RRF fuses by *position*, so it ignores the retriever scores
and reads only the order of each ranked list.
"""

from __future__ import annotations

from backend.server.search.service.fusion import FusedList, RankedList, register
from backend.server.search.service.rrf import RRF_K, reciprocal_rank_fusion


@register("rrf")
def rrf_fuse(ranked_lists: list[RankedList], params: dict) -> FusedList:
    """Fuse by Reciprocal Rank Fusion using the configured rank constant.

    ``rankConstant`` (default :data:`RRF_K`) dampens the contribution of
    lower-ranked items; larger values flatten the weight curve. Named a "rank
    constant", never "K", so it is never confused with a candidate limit.
    """
    k = params.get("rankConstant", RRF_K)
    try:
        k = int(k)
    except (TypeError, ValueError):
        k = RRF_K
    id_lists = [[item_id for item_id, _ in ranked] for ranked in ranked_lists]
    return reciprocal_rank_fusion(id_lists, k=max(k, 1))
