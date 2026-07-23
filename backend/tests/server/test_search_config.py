"""Unit tests for the stage-based search pipeline configuration.

Covers the two wire shapes (nested new / legacy flat), the documented legacy
migration rules, and the cross-stage validation.
"""

from __future__ import annotations

import pytest

from backend.server.search.service.config import (
    SearchConfigError,
    parse_config,
)


# --------------------------------------------------------------------------- #
# Legacy -> nested migration                                                   #
# --------------------------------------------------------------------------- #


def test_legacy_semantic_migrates_to_vector():
    cfg = parse_config({"searchMethod": "semantic", "topK": 7})
    assert cfg.retrieval.mode == "vector"
    assert cfg.retrieval.vector.candidate_limit == 7
    assert cfg.output.result_limit == 7


def test_legacy_embedding_alias_migrates_to_vector():
    cfg = parse_config({"searchMethod": "embedding", "topK": 5})
    assert cfg.retrieval.mode == "vector"


def test_legacy_keyword_migrates():
    cfg = parse_config({"searchMethod": "keyword", "topK": 9})
    assert cfg.retrieval.mode == "keyword"
    assert cfg.retrieval.keyword.candidate_limit == 9
    assert cfg.output.result_limit == 9


def test_legacy_hybrid_rrf_migration():
    """The headline backwards-compat guarantee: old Hybrid (RRF) keeps working."""
    cfg = parse_config({"searchMethod": "hybrid", "topK": 30})
    assert cfg.retrieval.mode == "hybrid"
    assert cfg.retrieval.vector.candidate_limit == 30
    assert cfg.retrieval.keyword.candidate_limit == 30
    assert cfg.fusion.strategy == "rrf"
    assert cfg.fusion.candidate_limit == 30
    assert cfg.fusion.parameters.rank_constant == 60
    assert cfg.reranking.enabled is False
    assert cfg.output.result_limit == 30


def test_legacy_hybrid_with_reranking_migration():
    cfg = parse_config(
        {
            "searchMethod": "hybrid",
            "topK": 30,
            "useReranking": True,
            "rerankerProviderId": "prov-1",
            "rerankerTopK": 5,
        }
    )
    assert cfg.reranking.enabled is True
    assert cfg.reranking.provider_id == "prov-1"
    # rerankerTopK becomes the final result count, not a reranker-only param.
    assert cfg.output.result_limit == 5


def test_legacy_missing_top_k_uses_default():
    cfg = parse_config({"searchMethod": "semantic"})
    assert cfg.retrieval.vector.candidate_limit == 10
    assert cfg.output.result_limit == 10


@pytest.mark.parametrize("bad", ["dense", "bm25", "nonsense"])
def test_legacy_unknown_strategy_rejected(bad):
    with pytest.raises(SearchConfigError, match="search strategy"):
        parse_config({"searchMethod": bad, "topK": 5})


def test_legacy_reranking_requires_provider():
    with pytest.raises(SearchConfigError, match="rerankerProviderId"):
        parse_config(
            {"searchMethod": "hybrid", "topK": 5, "useReranking": True, "rerankerTopK": 3}
        )


def test_legacy_reranking_requires_valid_top_k():
    with pytest.raises(SearchConfigError, match="rerankerTopK"):
        parse_config(
            {
                "searchMethod": "hybrid",
                "topK": 5,
                "useReranking": True,
                "rerankerProviderId": "p",
                "rerankerTopK": 0,
            }
        )


# --------------------------------------------------------------------------- #
# New nested shape                                                             #
# --------------------------------------------------------------------------- #


def test_new_shape_passthrough():
    cfg = parse_config(
        {
            "retrieval": {
                "mode": "hybrid",
                "vector": {"candidateLimit": 50},
                "keyword": {"candidateLimit": 40},
            },
            "fusion": {
                "strategy": "weighted",
                "candidateLimit": 30,
                "parameters": {
                    "vectorWeight": 2,
                    "keywordWeight": 1,
                    "normalization": "zscore",
                },
            },
            "reranking": {"enabled": True, "providerId": "p1"},
            "output": {"resultLimit": 5},
        }
    )
    assert cfg.retrieval.mode == "hybrid"
    assert cfg.retrieval.vector.candidate_limit == 50
    assert cfg.fusion.strategy == "weighted"
    assert cfg.fusion.parameters.vector_weight == 2
    assert cfg.fusion.parameters.normalization == "zscore"
    assert cfg.reranking.provider_id == "p1"
    assert cfg.output.result_limit == 5


def test_new_shape_defaults_to_vector_mode():
    cfg = parse_config({"runId": "x"})
    assert cfg.retrieval.mode == "vector"


# --------------------------------------------------------------------------- #
# Cross-stage validation                                                       #
# --------------------------------------------------------------------------- #


def test_fusion_pool_cannot_exceed_retriever_sum():
    with pytest.raises(SearchConfigError, match="Fusion candidate pool"):
        parse_config(
            {
                "retrieval": {
                    "mode": "hybrid",
                    "vector": {"candidateLimit": 10},
                    "keyword": {"candidateLimit": 10},
                },
                "fusion": {"strategy": "rrf", "candidateLimit": 50},
                "output": {"resultLimit": 5},
            }
        )


def test_final_results_cannot_exceed_final_stage_input():
    with pytest.raises(SearchConfigError, match="Final results"):
        parse_config(
            {
                "retrieval": {"mode": "vector", "vector": {"candidateLimit": 3}},
                "output": {"resultLimit": 10},
            }
        )


def test_reranking_enabled_requires_provider():
    with pytest.raises(SearchConfigError, match="reranker provider"):
        parse_config(
            {
                "retrieval": {"mode": "vector", "vector": {"candidateLimit": 20}},
                "reranking": {"enabled": True},
                "output": {"resultLimit": 5},
            }
        )


@pytest.mark.parametrize("limit", [0, -1])
def test_non_positive_candidate_limit_rejected(limit):
    with pytest.raises(SearchConfigError):
        parse_config(
            {"retrieval": {"mode": "vector", "vector": {"candidateLimit": limit}}}
        )


def test_derived_counts():
    cfg = parse_config(
        {
            "retrieval": {
                "mode": "hybrid",
                "vector": {"candidateLimit": 50},
                "keyword": {"candidateLimit": 30},
            },
            "fusion": {"strategy": "rrf", "candidateLimit": 25},
            "output": {"resultLimit": 5},
        }
    )
    assert cfg.retrieval_input_limit() == 80
    assert cfg.fused_pool_limit() == 25
    assert cfg.final_stage_input_limit() == 25
