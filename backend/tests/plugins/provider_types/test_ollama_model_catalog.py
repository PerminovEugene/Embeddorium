"""Scanning an Ollama server for the models it serves."""

from __future__ import annotations

from unittest.mock import patch

import httpx
import pytest

from backend.plugins.provider_types.base import ModelDiscoveryError
from backend.plugins.provider_types.ollama import _model_catalog

TAGS = {
    "models": [
        {
            "name": "llama3.2:3b",
            "size": 2_000_000_000,
            "details": {"family": "llama", "parameter_size": "3B"},
        },
        {
            "name": "nomic-embed-text:latest",
            "size": 274_302_450,
            "details": {"family": "nomic-bert", "quantization_level": "F16"},
        },
    ]
}

CAPABILITIES = {
    "llama3.2:3b": ["completion", "tools"],
    "nomic-embed-text:latest": ["embedding"],
}


def _handler(
    tags: dict | None = None,
    capabilities: dict[str, list[str]] | None = None,
    tags_status: int = 200,
):
    """A MockTransport handler standing in for an Ollama server."""

    def handle(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/api/tags"):
            return httpx.Response(tags_status, json=tags if tags is not None else TAGS)
        if request.url.path.endswith("/api/show"):
            import json

            model = json.loads(request.content)["model"]
            caps = (capabilities if capabilities is not None else CAPABILITIES).get(
                model
            )
            if caps is None:
                return httpx.Response(404, json={"error": "model not found"})
            return httpx.Response(200, json={"capabilities": caps})
        return httpx.Response(404)

    return handle


def _list_models(handler, base_url: str = "http://ollama:11434"):
    """Run a scan with *handler* standing in for the network."""
    real_client = httpx.Client

    def build(**kwargs):
        return real_client(**kwargs, transport=httpx.MockTransport(handler))

    with patch.object(_model_catalog.httpx, "Client", build):
        return _model_catalog.list_models(base_url)


def test_lists_every_pulled_model_sorted_by_name() -> None:
    models = _list_models(_handler())

    assert [m.name for m in models] == ["llama3.2:3b", "nomic-embed-text:latest"]


def test_tags_only_the_models_ollama_calls_embedders() -> None:
    models = {m.name: m for m in _list_models(_handler())}

    assert models["nomic-embed-text:latest"].model_types == ("embedding",)
    # Ollama has no "reranker" capability — it calls one a completion model — so
    # a non-embedding model claims nothing rather than being guessed at by name.
    # Empty, not None: the server *did* answer, which rules it out as an embedder.
    assert models["llama3.2:3b"].model_types == ()


def test_describes_a_model_from_its_details_without_parsing_them() -> None:
    models = {m.name: m for m in _list_models(_handler())}

    assert "nomic-bert" in models["nomic-embed-text:latest"].description
    assert "F16" in models["nomic-embed-text:latest"].description


def test_a_failed_capability_probe_leaves_the_model_unknown_not_negative() -> None:
    # /api/show 404s for every model; the catalogue is still useful without it.
    models = {m.name: m for m in _list_models(_handler(capabilities={}))}

    assert set(models) == {"llama3.2:3b", "nomic-embed-text:latest"}
    # None, not (): "the server did not say" must not be read as "it said no",
    # or a probe failure would silently hide the model from every capability.
    assert all(m.model_types is None for m in models.values())


def test_unreachable_server_raises_model_discovery_error() -> None:
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    with pytest.raises(ModelDiscoveryError) as exc:
        _list_models(refuse)

    assert "http://ollama:11434" in str(exc.value)


def test_non_ollama_endpoint_raises_model_discovery_error() -> None:
    def html(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text="<html>not ollama</html>")

    with pytest.raises(ModelDiscoveryError):
        _list_models(html)


def test_server_error_on_tags_raises_model_discovery_error() -> None:
    with pytest.raises(ModelDiscoveryError):
        _list_models(_handler(tags_status=500))


def test_entries_without_a_name_are_skipped() -> None:
    models = _list_models(_handler(tags={"models": [{"size": 1}, {"name": "keep:me"}]}))

    assert [m.name for m in models] == ["keep:me"]
