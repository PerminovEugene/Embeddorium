"""Ollama provider type: a local (or LAN) Ollama server over HTTP.

Networked but usually local: the ``url``/``port`` defaults point at a loopback
Ollama and are env-sourced (``OLLAMA_URL`` / ``OLLAMA_PORT``) so a container or a
different host can override them without editing this file. No API key — Ollama
is unauthenticated. The model to run is a capability-specific setting, so it lives
on the model-type handlers under ``model_types/``.

These are only *form defaults*; the endpoint a run actually uses is whatever the
provider row recorded. The default matters when the form is filled from inside a
container, where ``http://localhost`` is the container's own loopback and not the
host — set ``OLLAMA_URL`` to ``http://ollama`` (Ollama as a compose service,
profile "ollama") or ``http://host.docker.internal`` (Ollama on the host,
Mac/Windows Docker Desktop).
"""

from __future__ import annotations

from backend.plugins.provider_types._remote import (
    build_base_url,
    env_default,
    port_field,
    url_field,
)
from backend.plugins.provider_types.base import (
    DiscoveredModel,
    ModelDiscoveryError,
    ProviderTypeAdapter,
    ProviderTypeConfig,
    ResolvedConnection,
)

_DEFAULT_URL = "http://localhost"
_DEFAULT_PORT = "11434"


class OllamaProviderType(ProviderTypeAdapter):
    config = ProviderTypeConfig(
        name="ollama",
        label="Ollama",
        description=(
            "A local or LAN Ollama server reached over HTTP. Pulls and runs "
            "the named model; no API key required. Serves embedding models. "
            "Ollama has no rerank route, so cross-encoder reranking is a "
            "separate 'Rerank server' provider."
        ),
        type="remote",
        fields=[
            url_field(default=env_default("OLLAMA_URL", _DEFAULT_URL)),
            port_field(default=int(env_default("OLLAMA_PORT", _DEFAULT_PORT))),
        ],
        # Ollama enumerates the models it has pulled, so the form can offer a
        # scan instead of making the user type a tag from memory. It flags
        # embedding models, which is the only capability this provider serves —
        # so a model that does not claim it is genuinely ruled out.
        supports_model_discovery=True,
        detectable_model_types=("embedding",),
    )

    def resolve_connection(self) -> ResolvedConnection:
        return ResolvedConnection(
            base_url=build_base_url(self._get("url"), self._get("port")),
        )

    def discover_models(self) -> list[DiscoveredModel]:
        # Deferred import: pulls httpx only when a scan actually runs, and the
        # underscore-prefixed module is skipped by plugin discovery.
        from backend.plugins.provider_types.ollama._model_catalog import list_models

        base_url = self.resolve_connection().base_url
        if not base_url:
            raise ModelDiscoveryError("Set the Ollama URL before scanning for models")
        return list_models(base_url)
