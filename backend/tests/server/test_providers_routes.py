"""Provider CRUD metadata and validation routes."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.plugins.provider_types.base import (
    DiscoveredModel,
    ModelDiscoveryError,
)
from backend.server.dependencies import get_sql_store
from backend.server.providers.router import router

app = FastAPI()
app.include_router(router)
store = MagicMock()
app.dependency_overrides[get_sql_store] = lambda: store
client = TestClient(app)


def test_provider_configs_expose_every_discovered_provider() -> None:
    response = client.get("/providers/configs")

    assert response.status_code == 200
    configs = {item["name"]: item for item in response.json()}
    assert set(configs) == {"mock", "ollama", "openai", "rerank_server"}
    assert "cross_encoder" not in configs
    assert "fastembed" not in configs
    assert configs["mock"]["type"] == "builtin"
    assert configs["ollama"]["type"] == "remote"

    ollama = configs["ollama"]
    # Connection fields live at the provider level; the model to run is a
    # capability field under the matching model type.
    conn_keys = {field["key"] for field in ollama["fields"]}
    assert {"url", "port"} <= conn_keys
    # Ollama serves no rerank route, so it must not advertise the capability.
    assert ollama["supportedModelTypes"] == ["embedding"]

    model_types = {mt["modelType"]: mt for mt in ollama["modelTypes"]}
    assert any(f["key"] == "model_name" for f in model_types["embedding"]["fields"])

    # Reranking is a provider type of its own, with its own connection.
    reranker_provider = configs["rerank_server"]
    assert reranker_provider["supportedModelTypes"] == ["cross-encoder"]
    reranker_model_types = {
        mt["modelType"]: mt for mt in reranker_provider["modelTypes"]
    }
    reranker_fields = {
        f["key"] for f in reranker_model_types["cross-encoder"]["fields"]
    }
    assert {"model_name", "rerank_path"} <= reranker_fields


def test_create_rejects_unknown_provider_type() -> None:
    response = client.post(
        "/providers",
        json={
            "name": "bad",
            "providerType": "missing",
            "modelType": "embedding",
            "config": {},
        },
    )

    assert response.status_code == 400
    assert "Unknown provider type" in response.json()["detail"]
    store.providers.create.assert_not_called()


def test_create_rejects_invalid_provider_config() -> None:
    response = client.post(
        "/providers",
        json={
            "name": "bad mock",
            "providerType": "mock",
            "modelType": "embedding",
            "config": {"mock_dim": 0},
        },
    )

    assert response.status_code == 400
    assert "at least 1" in response.json()["detail"]


def test_configs_advertise_which_provider_types_can_be_scanned() -> None:
    configs = {item["name"]: item for item in client.get("/providers/configs").json()}

    assert configs["ollama"]["supportsModelDiscovery"] is True
    assert configs["mock"]["supportsModelDiscovery"] is False
    assert configs["openai"]["supportsModelDiscovery"] is False
    # What a scan can positively identify — the UI filters results on it.
    assert configs["ollama"]["detectableModelTypes"] == ["embedding"]


def test_discover_models_returns_the_scanned_catalogue() -> None:
    scanned = [
        DiscoveredModel(
            name="nomic-embed-text:latest",
            model_types=("embedding",),
            description="nomic-bert, F16",
        ),
        DiscoveredModel(name="llama3.2:3b"),
        DiscoveredModel(name="unprobed:latest", model_types=None),
    ]

    with patch(
        "backend.server.providers.router.discover_models", return_value=scanned
    ) as scan:
        response = client.post(
            "/providers/discover-models",
            json={"providerType": "ollama", "config": {"url": "http://ollama"}},
        )

    assert response.status_code == 200
    assert response.json() == [
        {
            "name": "nomic-embed-text:latest",
            "modelTypes": ["embedding"],
            "description": "nomic-bert, F16",
        },
        {"name": "llama3.2:3b", "modelTypes": [], "description": None},
        # null, not []: the server never answered for this one, so the UI must
        # not treat it as ruled out for the capability being configured.
        {"name": "unprobed:latest", "modelTypes": None, "description": None},
    ]
    # The config being edited is scanned, not a persisted provider row.
    scan.assert_called_once_with("ollama", {"url": "http://ollama"})


def test_discover_models_rejects_a_provider_that_cannot_be_scanned() -> None:
    response = client.post(
        "/providers/discover-models",
        json={"providerType": "mock", "config": {}},
    )

    assert response.status_code == 400
    assert "does not support model discovery" in response.json()["detail"]


def test_discover_models_reports_an_unreachable_server_as_upstream_failure() -> None:
    # A provider that is down is not a malformed request — the UI shows it as a
    # scan failure and leaves the form untouched.
    with patch(
        "backend.server.providers.router.discover_models",
        side_effect=ModelDiscoveryError("Could not reach the Ollama server"),
    ):
        response = client.post(
            "/providers/discover-models",
            json={"providerType": "ollama", "config": {}},
        )

    assert response.status_code == 502
    assert "Could not reach" in response.json()["detail"]
