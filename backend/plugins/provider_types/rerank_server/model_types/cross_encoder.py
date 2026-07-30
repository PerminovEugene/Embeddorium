"""Cross-encoder reranker model type, served by a rerank server over HTTP.

A cross-encoder scores ``(query, candidate)`` pairs jointly rather than producing
an embedding, so it serves the ``cross-encoder`` capability and is consumed by
the reranking stage of search rather than by the embed_chunks actor.

The model runs as a *networked* service, not in-process: the backend runs in
Docker and must keep torch/sentence-transformers out of the container image, so —
exactly like the embedding models — the reranker is reached over HTTP. The
provider (see ``../base.py``) owns the connection; this handler owns the
``model_name`` and the ``rerank_path``, because servers disagree on the route:
llama.cpp and vLLM serve ``v1/rerank``, Infinity serves ``rerank``.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from backend.plugins._fields import FieldSpec
from backend.plugins.provider_types._remote import env_default, model_name_field
from backend.plugins.provider_types.base import (
    ModelTypeConfig,
    ModelTypeHandler,
    ResolvedRerankTarget,
)

if TYPE_CHECKING:
    from backend.shared.clients.rerank_client import RerankClient

# The default when a config omits a model name. A HuggingFace repo id, which is
# what the servers in this family are started with — never an Ollama tag, since
# an Ollama-style tag here invites pointing the provider at an Ollama port, which
# serves no rerank route at all.
_CROSS_ENCODER_DEFAULT_MODEL = "BAAI/bge-reranker-v2-m3"

# Rerank endpoint path relative to the server URL. Servers disagree — llama.cpp
# and vLLM serve the OpenAI-compatible ``v1/rerank``, Infinity serves ``rerank``
# — so it is a per-model-type field rather than a client constant.
# Env-overridable for the default so a deployment can set its house standard once.
_DEFAULT_RERANK_PATH = env_default("RERANKER_PATH", "v1/rerank")


class RerankServerCrossEncoder(ModelTypeHandler):
    config = ModelTypeConfig(
        model_type="cross-encoder",
        label="Cross-Encoder reranker (HTTP)",
        fields=[
            model_name_field(default=_CROSS_ENCODER_DEFAULT_MODEL),
            FieldSpec(
                key="rerank_path",
                label="Rerank endpoint path",
                type="text",
                default=_DEFAULT_RERANK_PATH,
                placeholder="v1/rerank (llama.cpp, vLLM) | rerank (Infinity)",
                required=True,
            ),
        ],
    )

    def resolve_rerank(self) -> ResolvedRerankTarget:
        return ResolvedRerankTarget(
            provider="http_rerank",
            model=self._get("model_name") or _CROSS_ENCODER_DEFAULT_MODEL,
            base_url=self.connection.base_url,
            api_key=self.connection.api_key,
            path=(self._get("rerank_path") or _DEFAULT_RERANK_PATH).lstrip("/"),
        )

    def build_rerank_client(self) -> RerankClient:
        # Deferred import: the httpx client is only needed on the rerank path,
        # and the underscore-prefixed module is skipped by plugin discovery.
        from backend.plugins.provider_types._http_rerank_client import HttpRerankClient

        target = self.resolve_rerank()
        if not target.base_url:
            raise ValueError("cross-encoder provider requires a base_url")
        return HttpRerankClient(
            model=target.model,
            base_url=target.base_url,
            api_key=target.api_key,
            path=target.path,
        )
