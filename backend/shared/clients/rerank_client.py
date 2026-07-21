"""The structural interface every reranking client satisfies.

The reranking counterpart of
:class:`~backend.shared.clients.embed_client.EmbedClient`. Concrete reranker
clients live with the provider plugins that build them (see
``backend.plugins.provider_types._http_rerank_client``); this ``Protocol`` names
the single-method surface the search path drives, so a reranker model-type
handler can advertise ``build_rerank_client() -> RerankClient`` without shared
code importing any concrete client.
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable


@runtime_checkable
class RerankClient(Protocol):
    """A cross-encoder-style reranking client."""

    def rerank(self, query: str, texts: list[str]) -> list[float]:
        """Score each candidate in *texts* against *query*.

        Returns one score per text, positionally aligned with the input list;
        higher is more relevant.
        """
        ...
