"""Mock cross-encoder model type: reranking that shuffles, no model, no network.

The reranking sibling of ``embedding.py``, and for the same reason: the
quick-start has to work before anything else is running. A real ``cross-encoder``
needs a rerank server on the network (see ``rerank_server/``), so without this
handler the reranking stage is the one part of search that cannot be tried at
all until one is installed — the config, the stage snapshot, the degraded badge
and the re-ordered result table all stay unexercised.

It serves the same ``cross-encoder`` capability under the same contract, so
nothing downstream distinguishes it: the search path resolves a provider,
builds a client and calls ``rerank``. What comes back is a random permutation
(see ``../_rerank_client.py``) — deliberately meaningless, never a heuristic that
could be mistaken for relevance.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from backend.plugins._fields import FieldSpec
from backend.plugins.provider_types.base import (
    ModelTypeConfig,
    ModelTypeHandler,
    ResolvedRerankTarget,
)

if TYPE_CHECKING:
    from backend.shared.clients.rerank_client import RerankClient


class MockCrossEncoder(ModelTypeHandler):
    config = ModelTypeConfig(
        model_type="cross-encoder",
        label="Cross-Encoder reranker (mock)",
        # No model name and no connection: there is no model and nothing to
        # connect to. The seed is the only thing worth configuring — left blank
        # every search reshuffles, which is what you want when demonstrating
        # that the stage reorders; set, two searches are comparable.
        fields=[
            FieldSpec(
                key="seed",
                label="Shuffle seed",
                type="number",
                default=None,
                min=0,
                placeholder="blank = a new shuffle every search",
            ),
        ],
    )

    def resolve_rerank(self) -> ResolvedRerankTarget:
        # No base_url, no api_key and an empty ``path``: the client runs
        # in-process, so there is no endpoint to name. Everything that reads a
        # rerank target treats those as optional (the search path only formats
        # them into a failure message), so a URL-less target is coherent.
        return ResolvedRerankTarget(
            provider="mock",
            model="mock",
            path="",
        )

    def build_rerank_client(self) -> RerankClient:
        # Deferred import, mirroring every other handler: the underscore-prefixed
        # module is skipped by plugin discovery.
        from backend.plugins.provider_types.mock._rerank_client import MockRerankClient

        seed = self._get("seed")
        return MockRerankClient(seed=None if seed is None else int(seed))
