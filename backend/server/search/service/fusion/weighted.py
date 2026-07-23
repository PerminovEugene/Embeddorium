"""Weighted Score Fusion.

Each retriever's scores are normalised (min-max or z-score) onto a common scale,
then combined as a weighted sum: ``vectorWeight * vector + keywordWeight *
keyword``. The weights are normalised to sum to 1 before use — the one value the
pipeline rewrites, and it is communicated explicitly in the UI — so a caller can
express relative emphasis ("trust the vector retriever twice as much") without
having to make the numbers add up themselves.

Ranked lists are combined **positionally**: index 0 is the vector retriever,
index 1 the keyword retriever, matching the order the hybrid orchestrator passes
them in. Extra lists (none today) default to equal weight.
"""

from __future__ import annotations

from backend.server.search.service.fusion import (
    FusedList,
    RankedList,
    _normalized_maps,
    _sorted_fused,
    normalize_minmax,
    normalize_zscore,
    register,
)


def _weights_for(count: int, params: dict) -> list[float]:
    """Per-list weights normalised to sum 1.

    The first two positions take ``vectorWeight``/``keywordWeight``; any further
    lists default to an equal share. An all-zero (or absent) set falls back to
    uniform weights so fusion still produces a ranking.
    """
    raw: list[float] = []
    for i in range(count):
        if i == 0:
            raw.append(_as_float(params.get("vectorWeight"), 0.5))
        elif i == 1:
            raw.append(_as_float(params.get("keywordWeight"), 0.5))
        else:
            raw.append(1.0)
    total = sum(raw)
    if total <= 0:
        return [1.0 / count for _ in range(count)] if count else []
    return [w / total for w in raw]


def _as_float(value, default: float) -> float:
    try:
        out = float(value)
    except (TypeError, ValueError):
        return default
    return out if out >= 0 else default


@register("weighted")
def weighted_fuse(ranked_lists: list[RankedList], params: dict) -> FusedList:
    """Weighted sum of normalised retriever scores per item."""
    normalizer = (
        normalize_zscore
        if params.get("normalization") == "zscore"
        else normalize_minmax
    )
    maps = _normalized_maps(ranked_lists, normalizer)
    weights = _weights_for(len(ranked_lists), params)

    scores: dict[str, float] = {}
    for normed, weight in zip(maps, weights):
        for item_id, value in normed.items():
            scores[item_id] = scores.get(item_id, 0.0) + weight * value
    return _sorted_fused(scores)
