"""Unit tests for the pluggable fusion strategies.

Each strategy takes per-retriever ranked ``(id, score)`` lists (scores oriented
higher-is-better) and returns a fused ``(id, score)`` ranking. These tests pin
the behaviour that distinguishes the four strategies so the Search Lab
comparison is meaningful.
"""

from __future__ import annotations

import pytest

from backend.server.search.service.fusion import (
    FUSION_STRATEGIES,
    fuse,
    normalize_minmax,
    normalize_zscore,
)


def _ids(fused):
    return [item_id for item_id, _ in fused]


def test_all_four_strategies_registered():
    assert set(FUSION_STRATEGIES) == {"rrf", "dbsf", "weighted", "union"}


def test_unknown_strategy_falls_back_to_rrf():
    lists = [[("a", 1.0), ("b", 0.5)]]
    assert fuse("does-not-exist", lists, {}) == fuse("rrf", lists, {})


# --------------------------------------------------------------------------- #
# RRF                                                                          #
# --------------------------------------------------------------------------- #


def test_rrf_ignores_scores_uses_rank():
    # Same order, wildly different scores -> identical fusion (rank-only).
    a = [("x", 100.0), ("y", 99.0)]
    b = [("x", 0.01), ("y", 0.001)]
    assert fuse("rrf", [a], {}) == fuse("rrf", [b], {})


def test_rrf_rank_constant_flattens_gap():
    lists = [[("a", 1.0), ("b", 0.5)]]
    small = dict(fuse("rrf", lists, {"rankConstant": 1}))
    large = dict(fuse("rrf", lists, {"rankConstant": 1000}))
    assert (large["a"] - large["b"]) < (small["a"] - small["b"])


# --------------------------------------------------------------------------- #
# Weighted score fusion                                                        #
# --------------------------------------------------------------------------- #


def test_weighted_weights_shift_ranking():
    # Vector prefers a; keyword prefers b. Heavy vector weight -> a wins.
    vector = [("a", 1.0), ("b", 0.0)]
    keyword = [("b", 1.0), ("a", 0.0)]
    params = {"vectorWeight": 0.9, "keywordWeight": 0.1, "normalization": "minmax"}
    assert _ids(fuse("weighted", [vector, keyword], params))[0] == "a"
    params = {"vectorWeight": 0.1, "keywordWeight": 0.9, "normalization": "minmax"}
    assert _ids(fuse("weighted", [vector, keyword], params))[0] == "b"


def test_weighted_normalizes_weights_to_sum_one():
    # Weights 2 and 2 are equivalent to 0.5/0.5 after normalisation.
    vector = [("a", 1.0), ("b", 0.0)]
    keyword = [("b", 1.0), ("a", 0.0)]
    raw = fuse(
        "weighted", [vector, keyword], {"vectorWeight": 2, "keywordWeight": 2}
    )
    half = fuse(
        "weighted", [vector, keyword], {"vectorWeight": 0.5, "keywordWeight": 0.5}
    )
    assert dict(raw) == pytest.approx(dict(half))


def test_weighted_zero_weights_fall_back_to_uniform():
    vector = [("a", 1.0), ("b", 0.0)]
    keyword = [("b", 1.0), ("a", 0.0)]
    fused = fuse(
        "weighted", [vector, keyword], {"vectorWeight": 0, "keywordWeight": 0}
    )
    # Uniform weighting of symmetric inputs -> both items tie, order by id.
    assert set(_ids(fused)) == {"a", "b"}


# --------------------------------------------------------------------------- #
# DBSF                                                                         #
# --------------------------------------------------------------------------- #


def test_dbsf_rewards_agreement_across_retrievers():
    # "shared" is the top hit in *both* lists, so summing its two high z-scores
    # lifts it above items that are strong in only one list.
    vector = [("shared", 1.0), ("v_only", 0.5), ("w", 0.0)]
    keyword = [("shared", 1.0), ("k_only", 0.5), ("z", 0.0)]
    fused = _ids(fuse("dbsf", [vector, keyword], {}))
    assert fused[0] == "shared"


def test_dbsf_uses_distribution_shape_not_just_rank():
    # DBSF standardises each list, so an item that is an outlier within its
    # distribution can outrank one that is merely "first by a hair". Here b is a
    # strong outlier in the keyword list while a only narrowly leads the vector
    # list, so the fused winner is b — a rank-only method (RRF) would tie them.
    vector = [("a", 0.51), ("b", 0.50), ("c", 0.49)]
    keyword = [("b", 1.0), ("a", 0.0), ("c", 0.0)]
    assert _ids(fuse("dbsf", [vector, keyword], {}))[0] == "b"


# --------------------------------------------------------------------------- #
# Union-only                                                                   #
# --------------------------------------------------------------------------- #


def test_union_dedupes_and_orders_by_best_rank():
    vector = [("a", 0.9), ("b", 0.5), ("c", 0.1)]
    keyword = [("c", 5.0), ("d", 3.0)]
    fused = _ids(fuse("union", [vector, keyword], {}))
    # Every id appears once.
    assert sorted(fused) == ["a", "b", "c", "d"]
    # a (rank 0) and c (rank 0 in keyword) share the best rank -> id tie-break.
    assert fused[0] in {"a", "c"}
    assert set(fused[:2]) == {"a", "c"}


# --------------------------------------------------------------------------- #
# Normalisation helpers                                                        #
# --------------------------------------------------------------------------- #


def test_minmax_maps_to_unit_interval():
    assert normalize_minmax([0.0, 5.0, 10.0]) == [0.0, 0.5, 1.0]


def test_minmax_degenerate_list_is_all_one():
    assert normalize_minmax([3.0, 3.0]) == [1.0, 1.0]


def test_zscore_zero_variance_is_all_zero():
    assert normalize_zscore([2.0, 2.0, 2.0]) == [0.0, 0.0, 0.0]
