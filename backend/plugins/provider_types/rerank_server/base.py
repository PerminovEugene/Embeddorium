"""Rerank-server provider type: a dedicated reranking endpoint over HTTP.

Its own provider type rather than a capability bolted onto ``ollama``, because a
provider type *is* its connection — and the connection a reranker needs is not an
Ollama server. Ollama serves no rerank route at any path (``/api/rerank``,
``/v1/rerank``, … all 404), so a cross-encoder offered under the Ollama provider
inherits ``OLLAMA_URL``/``OLLAMA_PORT`` defaults that can never answer, and every
search silently keeps its retrieval ordering. Splitting the provider makes the
misconfiguration unrepresentable instead of merely documented.

What *does* answer is any server speaking the Jina/Cohere rerank contract
(``POST <path>`` with ``{"model", "query", "documents"}`` →
``{"results": [{"index", "relevance_score"}, ...]}``):

- **llama.cpp** — ``llama-server --reranking -m bge-reranker-v2-m3.gguf``. The
  local default: one binary, no Python, runs the same GGUF Ollama already pulled.
- **Infinity**, **TEI**, **vLLM** — heavier servers, same contract.
- **Jina** / **Cohere** — hosted, and the reason ``api_key`` is offered here.

``url``/``port`` are env-sourced (``RERANKER_URL`` / ``RERANKER_PORT``) so a
container or a different host overrides them without editing this file. The
default port is 8012 rather than llama.cpp's own 8080, which this stack already
gives to the MCP server.

These are only *form defaults*; a run uses whatever the provider row recorded.
The default matters when the form is filled from inside a container, where
``http://localhost`` is the container's loopback and not the host — set
``RERANKER_URL=http://host.docker.internal`` for a rerank server on the host
(Mac/Windows Docker Desktop), exactly as with Ollama.
"""

from __future__ import annotations

from backend.plugins.provider_types._remote import (
    api_key_field,
    build_base_url,
    env_default,
    port_field,
    url_field,
)
from backend.plugins.provider_types.base import (
    ProviderTypeAdapter,
    ProviderTypeConfig,
    ResolvedConnection,
)

_DEFAULT_URL = "http://localhost"
_DEFAULT_PORT = "8012"


class RerankServerProviderType(ProviderTypeAdapter):
    config = ProviderTypeConfig(
        name="rerank_server",
        label="Rerank server (llama.cpp / Infinity / TEI / vLLM)",
        description=(
            "A reranking server reached over HTTP, speaking the Jina/Cohere "
            "rerank contract. Run one locally with "
            "`llama-server --reranking -m <reranker>.gguf --port 8012`, or "
            "point this at Infinity, TEI, vLLM, Jina or Cohere. Note this is "
            "NOT an Ollama endpoint: Ollama serves no rerank route."
        ),
        type="remote",
        fields=[
            url_field(default=env_default("RERANKER_URL", _DEFAULT_URL)),
            port_field(default=int(env_default("RERANKER_PORT", _DEFAULT_PORT))),
            api_key_field(),
        ],
        # No scan: the servers in this family expose the loaded model under
        # incompatible routes (llama.cpp ``/v1/models``, Infinity ``/models``,
        # Cohere none at all), and each serves exactly one reranker anyway — so
        # there is no catalogue worth enumerating.
        supports_model_discovery=False,
    )

    def resolve_connection(self) -> ResolvedConnection:
        return ResolvedConnection(
            base_url=build_base_url(self._get("url"), self._get("port")),
            api_key=self._get("api_key") or None,
        )
