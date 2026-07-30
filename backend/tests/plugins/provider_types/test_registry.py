"""Provider/model-type discovery, defaults, and target resolution."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest

from backend.plugins.provider_types.base import DiscoveredModel
from backend.plugins.provider_types.mock._embed_client import MockEmbedClient
from backend.plugins.provider_types.ollama.base import OllamaProviderType
from backend.plugins.provider_types.ollama.model_types.embedding import (
    OllamaEmbedding,
)
from backend.plugins.provider_types.openai.model_types.embedding import (
    OpenAIEmbedding,
)
from backend.plugins.provider_types.registry import (
    build_embed_client,
    discover_models,
    build_rerank_client,
    list_provider_type_configs,
    resolve_embed_dimension,
    resolve_embed_target,
    resolve_rerank_target,
    validate_provider,
)


def test_registry_discovers_builtin_providers() -> None:
    configs = {config.name: config for config in list_provider_type_configs()}
    # Reranking is its own provider type again, because a provider type *is* a
    # connection and a rerank server is not an Ollama server.
    assert set(configs) == {"mock", "ollama", "openai", "rerank_server"}
    assert "cross_encoder" not in configs
    assert "fastembed" not in configs
    assert configs["mock"].type == "builtin"
    assert configs["openai"].type == "remote"
    assert configs["ollama"].type == "remote"
    assert configs["rerank_server"].type == "remote"


def test_cross_encoder_is_served_by_the_rerank_server_provider() -> None:
    configs = {config.name: config for config in list_provider_type_configs()}
    reranker_provider = configs["rerank_server"]
    assert reranker_provider.supported_model_types == ("cross-encoder",)
    reranker = next(
        mt for mt in reranker_provider.model_types if mt.model_type == "cross-encoder"
    )
    field_keys = {f.key for f in reranker.fields}
    assert {"model_name", "rerank_path"} <= field_keys
    # Connection (url/port/api_key) lives on the provider, not the model type.
    conn_keys = {f.key for f in reranker_provider.fields}
    assert {"url", "port", "api_key"} <= conn_keys


def test_ollama_does_not_offer_a_capability_it_cannot_serve() -> None:
    """Ollama exposes no rerank route, so it must not offer ``cross-encoder``.

    Offering it there is what made every reranker inherit OLLAMA_URL/OLLAMA_PORT
    defaults and 404 on every search, degrading silently to retrieval order.
    """
    configs = {config.name: config for config in list_provider_type_configs()}
    ollama = configs["ollama"]
    assert ollama.supported_model_types == ("embedding",)
    with pytest.raises(ValueError, match="does not support"):
        validate_provider("ollama", "cross-encoder", {})


def test_validate_provider_resolves_defaults_and_drops_unknown_keys() -> None:
    config = validate_provider(
        "ollama",
        "embedding",
        {"model_name": "nomic-embed-text", "unknown": "ignored"},
    )
    assert config["model_name"] == "nomic-embed-text"
    # Connection defaults are backfilled alongside the model-type fields.
    assert "url" in config
    assert "port" in config
    assert "unknown" not in config


def test_validate_provider_rejects_wrong_model_type() -> None:
    with pytest.raises(ValueError, match="does not support"):
        validate_provider("mock", "text", {})


def test_cross_encoder_resolves_rerank_target_over_http() -> None:
    # A cross-encoder resolves to a remote HTTP rerank endpoint — the model runs
    # out-of-container over HTTP (llama.cpp/vLLM/Infinity), never in-process, so
    # torch never enters the backend image.
    target = resolve_rerank_target(
        "rerank_server",
        "cross-encoder",
        {
            "url": "http://reranker.test",
            "port": 8000,
            "model_name": "BAAI/bge-reranker-v2-m3",
        },
    )
    assert target.provider == "http_rerank"
    assert target.model == "BAAI/bge-reranker-v2-m3"
    assert target.base_url == "http://reranker.test:8000"


def test_cross_encoder_fills_field_defaults() -> None:
    config = validate_provider("rerank_server", "cross-encoder", {})
    assert config["model_name"] == "BAAI/bge-reranker-v2-m3"
    assert config["rerank_path"] == "v1/rerank"
    # Remote connection fields come from the rerank_server provider, and its port
    # default must not be Ollama's — that is the bug this split removed.
    assert config["url"]
    assert config["port"] != 11434


def test_cross_encoder_cannot_be_used_as_embed_target() -> None:
    with pytest.raises(NotImplementedError, match="does not support embedding"):
        resolve_embed_target("rerank_server", "cross-encoder", {})


def test_build_embed_client_builds_the_handler_owned_client() -> None:
    # The mock embedding handler owns building its client from its own config —
    # the registry dispatches to it with no per-provider branching.
    client = build_embed_client("mock", "embedding", {"mock_dim": 12})
    assert isinstance(client, MockEmbedClient)
    assert client.get_embedding_dimension() == 12


def test_build_embed_client_rejects_unknown_type() -> None:
    # An unknown/legacy provider type must raise: the in-process HuggingFace
    # fallback was removed, so there is no local model to degrade to.
    with pytest.raises(ValueError, match="Unknown provider type"):
        build_embed_client("legacy_type", "embedding", {"model_name": "x"})


def test_resolve_embed_target_rejects_unknown_type() -> None:
    with pytest.raises(ValueError, match="Unknown provider type"):
        resolve_embed_target("legacy_type", "embedding", {"model_name": "x"})


def test_build_rerank_client_builds_the_handler_owned_client() -> None:
    # The cross-encoder handler owns building its client, so the search path
    # never dispatches on the resolved target's provider key.
    from backend.plugins.provider_types._http_rerank_client import HttpRerankClient

    client = build_rerank_client(
        "rerank_server",
        "cross-encoder",
        {
            "url": "http://reranker.test",
            "port": 8000,
            "model_name": "BAAI/bge-reranker-v2-m3",
            "rerank_path": "rerank",
        },
    )
    assert isinstance(client, HttpRerankClient)
    assert client.model == "BAAI/bge-reranker-v2-m3"
    assert client.base_url == "http://reranker.test:8000"
    assert client.path == "rerank"


def test_build_rerank_client_rejects_an_embedding_capability() -> None:
    with pytest.raises(NotImplementedError, match="does not support reranking"):
        build_rerank_client("mock", "embedding", {})


def test_build_embed_client_rejects_a_reranker_capability() -> None:
    with pytest.raises(NotImplementedError, match="does not support embedding"):
        build_embed_client("rerank_server", "cross-encoder", {})


def test_openai_resolves_connection_settings() -> None:
    target = resolve_embed_target(
        "openai",
        "embedding",
        {
            "url": "https://example.test/v1",
            "port": None,
            "api_key": "secret",
            "model_name": "embed-v1",
        },
    )
    assert target.provider == "openai"
    assert target.model == "embed-v1"
    assert target.base_url == "https://example.test/v1"
    assert target.api_key == "secret"


# --- vector dimension ------------------------------------------------------
#
# The handler owns its own dimension: it is what names a run's collection, so a
# model of a different size never lands in an existing collection it cannot fit.


def test_mock_reports_its_configured_dimension() -> None:
    """ "mock" names no vector space, so only mock_dim distinguishes two of them."""
    assert resolve_embed_dimension("mock", "embedding", {"mock_dim": 1024}) == 1024
    assert resolve_embed_dimension("mock", "embedding", {"mock_dim": 4096}) == 4096


def test_mock_falls_back_to_its_field_default() -> None:
    assert resolve_embed_dimension("mock", "embedding", {}) is not None


# The remote handlers are patched at their own class, not at ModelTypeHandler:
# each overrides build_embed_client, so a base-class patch would not intercept
# them and the test would embed against a real server.
_REMOTE_HANDLERS = [
    (
        "ollama",
        OllamaEmbedding,
        {"model_name": "bge-m3"},
    ),
    (
        "openai",
        OpenAIEmbedding,
        {"url": "https://x.test", "model_name": "embed-v1"},
    ),
]


@pytest.mark.parametrize(("provider_type", "handler_cls", "config"), _REMOTE_HANDLERS)
def test_remote_providers_measure_the_model(provider_type, handler_cls, config) -> None:
    """The size comes from the model itself, not from its name.

    An Ollama tag can be re-pulled onto a different model and an
    OpenAI-compatible server can serve several sizes under one name, so the
    dimension that ends up in the collection name has to be measured.
    """
    client = MagicMock()
    client.get_embedding_dimension.return_value = 1024

    with patch.object(handler_cls, "build_embed_client", return_value=client) as build:
        assert resolve_embed_dimension(provider_type, "embedding", config) == 1024

    build.assert_called_once()


@pytest.mark.parametrize(("provider_type", "handler_cls", "config"), _REMOTE_HANDLERS)
def test_an_unreachable_provider_raises_rather_than_guessing(
    provider_type, handler_cls, config
) -> None:
    """A guessed size would name a second collection for one model's vectors."""
    client = MagicMock()
    client.get_embedding_dimension.side_effect = ConnectionError("provider down")

    with patch.object(handler_cls, "build_embed_client", return_value=client):
        with pytest.raises(ConnectionError):
            resolve_embed_dimension(provider_type, "embedding", config)


def test_resolve_embed_dimension_rejects_unknown_type() -> None:
    with pytest.raises(ValueError, match="Unknown provider type"):
        resolve_embed_dimension("legacy_type", "embedding", {})


def test_a_reranker_capability_has_no_embedding_dimension() -> None:
    with pytest.raises(NotImplementedError, match="does not support embedding"):
        resolve_embed_dimension("rerank_server", "cross-encoder", {})


def test_only_providers_that_can_enumerate_models_advertise_discovery() -> None:
    configs = {config.name: config for config in list_provider_type_configs()}

    # Ollama lists what it has pulled; the in-process mock has no catalogue and
    # a bare OpenAI-compatible endpoint is not assumed to expose one.
    assert configs["ollama"].supports_model_discovery is True
    assert configs["mock"].supports_model_discovery is False
    assert configs["openai"].supports_model_discovery is False
    # Rerank servers each host exactly one model behind incompatible catalogue
    # routes, so there is nothing worth scanning.
    assert configs["rerank_server"].supports_model_discovery is False

    # "embedding" is the only capability Ollama serves, so its scan's silence is
    # a complete answer — and the UI filters on that.
    assert configs["ollama"].detectable_model_types == ("embedding",)
    assert configs["mock"].detectable_model_types == ()


def test_discover_models_is_rejected_for_a_provider_that_does_not_support_it() -> None:
    with pytest.raises(ValueError, match="does not support model discovery"):
        discover_models("mock", {})


def test_discover_models_rejects_an_unknown_provider_type() -> None:
    with pytest.raises(ValueError, match="Unknown provider type"):
        discover_models("legacy_type", {})


def test_discover_models_drops_capabilities_the_provider_cannot_serve() -> None:
    """A suggestion the provider could not be saved as must never reach the UI."""
    scanned = [
        DiscoveredModel(name="nomic-embed-text", model_types=("embedding", "text")),
        DiscoveredModel(name="llama3.2:3b"),
        DiscoveredModel(name="unprobed:latest", model_types=None),
    ]

    with patch.object(OllamaProviderType, "discover_models", return_value=scanned):
        models = discover_models("ollama", {"url": "http://ollama", "port": 11434})

    # "text" is not a capability any ollama handler serves, so it is filtered
    # out; the model itself is still offered, just without that claim.
    assert [(m.name, m.model_types) for m in models] == [
        ("nomic-embed-text", ("embedding",)),
        ("llama3.2:3b", ()),
        # Unknown stays unknown — narrowing it to () would turn "did not say"
        # into "said no" and hide the model from the capability being configured.
        ("unprobed:latest", None),
    ]
