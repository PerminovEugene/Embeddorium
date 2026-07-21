"""Collection names must identify the model that built the collection.

Qdrant fixes a collection's vector size at creation time, so a name that does
not vary with the model silently routes a second model's vectors into the first
model's collection — which is exactly the ``Vector dimension error: expected
dim: 4096, got 1024`` this module exists to prevent.
"""

from __future__ import annotations

from backend.shared.storage.vector.collection_naming import (
    build_collection_name,
    build_collection_prefix,
    build_model_postfix,
    sanitize_part,
)


def _name(dataset: str, **postfix) -> str:
    return build_collection_name(
        base="BASE",
        dataset_name=dataset,
        model_postfix=build_model_postfix(**postfix),
    )


# --- the regression this module was written for ----------------------------


def test_two_models_never_share_a_collection() -> None:
    small = _name("laws", provider_type="ollama", model="bge-m3")
    large = _name("laws", provider_type="ollama", model="qwen3-embedding:8b")
    assert small != large


def test_two_mock_dimensions_never_share_a_collection() -> None:
    """The mock model is always called "mock", so only its dimension separates them."""
    small = _name("laws", provider_type="mock", model="mock", dimension=1024)
    large = _name("laws", provider_type="mock", model="mock", dimension=4096)
    assert small != large


def test_the_same_model_always_resolves_to_the_same_name() -> None:
    """Ingestion and search resolve the name independently; they must agree."""
    args = {"provider_type": "ollama", "model": "qwen3-embedding"}
    assert _name("laws", **args) == _name("laws", **args)


# --- composition -----------------------------------------------------------


def test_name_is_base_dataset_and_model() -> None:
    assert (
        _name("laws", provider_type="ollama", model="bge-m3")
        == "BASE_laws_ollama_bge-m3"
    )


def test_dataset_name_is_used_verbatim() -> None:
    # Hyphenated dataset names are already in use; sanitizing them would rename
    # (and so strand) collections that exist today.
    assert "estonian-laws" in _name("estonian-laws", provider_type="mock", model="mock")


def test_dimension_is_appended_when_supplied() -> None:
    assert (
        build_model_postfix(provider_type="mock", model="mock", dimension=1024)
        == "mock_mock_d1024"
    )


def test_dimension_is_omitted_when_not_supplied() -> None:
    """Only for reconstructing a legacy name; live callers always pass one."""
    assert (
        build_model_postfix(provider_type="ollama", model="bge-m3") == "ollama_bge-m3"
    )


def test_one_model_resized_behind_its_name_gets_a_new_collection() -> None:
    """The measured dimension, not the name, is what pins the vector space."""
    before = _name("laws", provider_type="ollama", model="bge-m3", dimension=1024)
    after = _name("laws", provider_type="ollama", model="bge-m3", dimension=4096)
    assert before != after


def test_prefix_is_shared_by_every_model_of_a_dataset() -> None:
    prefix = build_collection_prefix(base="BASE", dataset_name="laws")
    assert _name("laws", provider_type="mock", model="mock").startswith(prefix)
    assert _name("laws", provider_type="ollama", model="bge-m3").startswith(prefix)
    # The legacy, model-agnostic name shares it too, which is what lets the
    # dataset reset still find collections created before this scheme.
    assert "BASE_laws_qwen_embed_8b".startswith(prefix)


# --- sanitizing ------------------------------------------------------------


def test_model_identifiers_are_folded_into_safe_characters() -> None:
    assert (
        build_model_postfix(provider_type="ollama", model="qwen3-embedding:8b")
        == "ollama_qwen3-embedding_8b"
    )
    assert (
        build_model_postfix(provider_type="openai", model="nomic-ai/nomic-embed-v1.5")
        == "openai_nomic-ai_nomic-embed-v1_5"
    )


def test_sanitizing_collapses_runs_and_trims_edges() -> None:
    assert sanitize_part("//a::b//") == "a_b"


def test_distinct_models_stay_distinct_after_sanitizing() -> None:
    """Folding unsafe characters must not merge two different models."""
    a = build_model_postfix(provider_type="ollama", model="bge:m3")
    b = build_model_postfix(provider_type="ollama", model="bge:large")
    assert a != b


def test_a_missing_model_still_yields_a_usable_postfix() -> None:
    assert build_model_postfix(provider_type="mock") == "mock"
