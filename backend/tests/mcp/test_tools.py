"""Tests for the payload-shaping the MCP tools do (``backend/mcp/tools/``).

These cover the places where a tool is more than a pass-through: the prep-config
patch merge, the staged search configuration, and the run summary that flattens
a pipeline's nested actor-config snapshot.
"""

from __future__ import annotations

import pytest

from backend.mcp.tools import datasets, pipelines, search


# --------------------------------------------------------------------------- #
# Preparation config                                                           #
# --------------------------------------------------------------------------- #


def test_prep_config_patch_keeps_untouched_blocks():
    """The API's PUT replaces the whole config, so a partial patch must be
    merged against the current one or the other blocks silently reset."""
    current = {
        "validate_source": {"normalize_urls": True, "dedup": True},
        "fetch_source": {"verify_tls": False, "timeout_seconds": 90},
        "schedule_discovered_links": {"follow_child_links": True, "max_depth": 3},
    }

    merged = datasets._merge(current, {"schedule_discovered_links": {"max_depth": 1}})

    # The edited key changed, its siblings inside the same block survived...
    assert merged["schedule_discovered_links"] == {"follow_child_links": True, "max_depth": 1}
    # ...and so did the blocks the caller never mentioned.
    assert merged["fetch_source"] == {"verify_tls": False, "timeout_seconds": 90}
    assert merged["validate_source"] == {"normalize_urls": True, "dedup": True}


def test_prep_config_patch_adds_a_missing_block():
    merged = datasets._merge({"parse_source": {"parser": "auto"}}, {"filter_documents": {"enabled": False}})

    assert merged["filter_documents"] == {"enabled": False}
    assert merged["parse_source"] == {"parser": "auto"}


def test_indexable_statuses_match_the_backend():
    from backend.shared.models import INDEXABLE_PREPARATION_STATUSES

    assert set(datasets.INDEXABLE_STATUSES) == {str(s) for s in INDEXABLE_PREPARATION_STATUSES}


# --------------------------------------------------------------------------- #
# Search configuration                                                         #
# --------------------------------------------------------------------------- #


def test_retrieval_block_omits_the_inactive_retriever():
    assert search._retrieval_block("vector", 30, 40) == {
        "mode": "vector",
        "vector": {"candidateLimit": 30},
    }
    assert search._retrieval_block("keyword", 30, 40) == {
        "mode": "keyword",
        "keyword": {"candidateLimit": 40},
    }
    assert search._retrieval_block("hybrid", 30, 40) == {
        "mode": "hybrid",
        "vector": {"candidateLimit": 30},
        "keyword": {"candidateLimit": 40},
    }


@pytest.mark.parametrize(
    "strategy,expected",
    [
        ("rrf", {"rankConstant": 60}),
        ("weighted", {"vectorWeight": 0.7, "keywordWeight": 0.3, "normalization": "minmax"}),
        ("dbsf", {}),
        ("union", {}),
    ],
)
def test_fusion_parameters_are_strategy_specific(strategy, expected):
    assert search._fusion_parameters(strategy, 60, 0.7, 0.3, "minmax") == expected


def test_search_config_parses_as_the_backend_pipeline_config():
    """The tool's nested configuration must satisfy the same validator the
    server runs, so a valid tool call cannot produce a 400."""
    from backend.shared.models.search_config import parse_config

    configuration = {
        "retrieval": search._retrieval_block("hybrid", 30, 30),
        "fusion": {
            "strategy": "rrf",
            "candidateLimit": 20,
            "parameters": search._fusion_parameters("rrf", 60, 0.5, 0.5, "minmax"),
        },
        "reranking": {"enabled": True, "providerId": "8141cf61-9318-44c9-93a2-e1ccdba1c2e5"},
        "output": {"resultLimit": 4},
    }

    cfg = parse_config(configuration)

    assert cfg.retrieval.mode == "hybrid"
    assert cfg.fusion.candidate_limit == 20
    assert cfg.reranking.enabled
    assert cfg.output.result_limit == 4


def test_inputs_require_at_least_one_query():
    with pytest.raises(ValueError, match="at least one"):
        search._inputs([], [], save_queries=False)


def test_inputs_carry_the_save_flag_and_unique_ids():
    items = search._inputs(["a", "b"], None, save_queries=True)

    assert [i["id"] for i in items] == ["q0", "q1"]
    assert all(i["saveQuery"] for i in items)


def test_hit_trims_chunk_text():
    hit = search._hit({"chunkText": "x" * 100, "score": 0.5, "sourceUrl": "u"}, 10)

    assert hit["chunk_text"] == "x" * 10 + "…"
    assert hit["score"] == 0.5
    assert hit["source_url"] == "u"


def test_hit_keeps_full_text_when_truncation_is_disabled():
    assert search._hit({"chunkText": "x" * 100}, 0)["chunk_text"] == "x" * 100


# --------------------------------------------------------------------------- #
# Pipeline summary                                                             #
# --------------------------------------------------------------------------- #


def test_summarize_reads_the_provider_from_inside_embed_chunks():
    """The provider snapshot lives under actor_configs.embed_chunks.provider,
    not at the top level of the run."""
    run = {
        "id": "715117b1-bc7d-4249-8d2f-0e5bb4a7e623",
        "name": "mcp-roadmap-mxbai",
        "status": "completed",
        "dimension": 1024,
        "dataset": {"id": "d-1", "name": "mcp-roadmap-community"},
        "actorConfigs": {
            "chunk_document": {"chunker": "text_recursive", "settings": {"chunk_size": 900}},
            "vector_store": {"collection": "BASE_x_d1024", "similarity": "cosine"},
            "embed_chunks": {"provider": {"id": "p-1", "config": {"model_name": "mxbai-embed-large:latest"}}},
        },
    }

    summary = pipelines._summarize(run)

    assert summary["embedding_provider_id"] == "p-1"
    assert summary["embedding_model"] == "mxbai-embed-large:latest"
    assert summary["chunker"] == "text_recursive"
    assert summary["collection"] == "BASE_x_d1024"
    assert summary["dataset_name"] == "mcp-roadmap-community"


def test_summarize_tolerates_a_run_with_no_actor_configs():
    summary = pipelines._summarize({"id": "r-1", "dataset": {}, "actorConfigs": {}})

    assert summary["pipeline_id"] == "r-1"
    assert summary["embedding_provider_id"] is None
    assert summary["collection"] is None
