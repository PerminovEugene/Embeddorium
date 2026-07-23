"""Pluggable fusion strategies for hybrid retrieval.

Hybrid search runs several retrievers (dense + BM25) and must combine their
rankings into one. Rather than hard-wiring Reciprocal Rank Fusion into the
hybrid path, fusion is a small registry of interchangeable strategies so the
user can pick one per search and the Search Lab can compare how each reshapes
the results.

Contract
--------
Every strategy takes a list of **ranked lists**, one per retriever. Each ranked
list is ``[(item_id, score), ...]`` ordered best-first, with ``score`` already
normalised so **higher is better** (the caller flips BM25's negated score at the
boundary — see ``service/keyword.py``). A strategy returns ``[(item_id,
fused_score), ...]`` sorted by descending fused score, deterministic on ties.

``fuse(strategy, ranked_lists, params)`` dispatches to the chosen strategy;
``FUSION_STRATEGIES`` is the id -> callable registry the config layer validates
against.
"""

from __future__ import annotations

from statistics import mean, pstdev
from typing import Callable

RankedList = list[tuple[str, float]]
FusedList = list[tuple[str, float]]
FusionFn = Callable[[list[RankedList], dict], FusedList]

# Populated at import time by each strategy module registering itself below.
FUSION_STRATEGIES: dict[str, FusionFn] = {}


def register(strategy_id: str) -> Callable[[FusionFn], FusionFn]:
    def wrap(fn: FusionFn) -> FusionFn:
        FUSION_STRATEGIES[strategy_id] = fn
        return fn

    return wrap


def fuse(strategy: str, ranked_lists: list[RankedList], params: dict) -> FusedList:
    """Fuse *ranked_lists* with the named *strategy*.

    Unknown strategies fall back to RRF rather than failing the search — the
    config layer already validates the strategy up front, so this is a safety
    net, not a routine path.
    """
    fn = FUSION_STRATEGIES.get(strategy) or FUSION_STRATEGIES["rrf"]
    return fn(ranked_lists, params or {})


# --------------------------------------------------------------------------- #
# Shared score-normalisation helpers (used by weighted / dbsf)                 #
# --------------------------------------------------------------------------- #


def normalize_minmax(scores: list[float]) -> list[float]:
    """Scale to [0, 1]. A degenerate (all-equal) list maps to all 1.0 so a
    retriever with no score spread still contributes its full weight."""
    if not scores:
        return []
    lo, hi = min(scores), max(scores)
    if hi == lo:
        return [1.0 for _ in scores]
    span = hi - lo
    return [(s - lo) / span for s in scores]


def normalize_zscore(scores: list[float]) -> list[float]:
    """Standardise to zero mean / unit variance. A zero-variance list maps to
    all 0.0 (it carries no discriminative signal)."""
    if not scores:
        return []
    mu = mean(scores)
    sigma = pstdev(scores)
    if sigma == 0:
        return [0.0 for _ in scores]
    return [(s - mu) / sigma for s in scores]


def _normalized_maps(
    ranked_lists: list[RankedList],
    normalizer: Callable[[list[float]], list[float]],
) -> list[dict[str, float]]:
    """Per-list ``{id: normalized_score}`` maps, normalising each list on its
    own so incomparable score scales are made comparable before combining."""
    maps: list[dict[str, float]] = []
    for ranked in ranked_lists:
        ids = [item_id for item_id, _ in ranked]
        normed = normalizer([score for _, score in ranked])
        maps.append(dict(zip(ids, normed)))
    return maps


def _sorted_fused(scores: dict[str, float]) -> FusedList:
    """Descending by score, ties broken by id for deterministic output."""
    return sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))


# Import strategy modules for their registration side effects. Kept at the
# bottom so the shared helpers above are defined first.
from backend.server.search.service.fusion import (  # noqa: E402,F401
    dbsf,
    rrf,
    union,
    weighted,
)

__all__ = [
    "FUSION_STRATEGIES",
    "FusedList",
    "RankedList",
    "fuse",
    "normalize_minmax",
    "normalize_zscore",
    "register",
]
