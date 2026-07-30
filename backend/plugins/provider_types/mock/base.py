"""Mock provider type: random vectors and random reranking, no model, no network.

Used for fast pipeline dry runs and tests. It has no connection to configure —
every setting (the vector ``mock_dim``, the reranker ``seed``) is
capability-specific and lives on a model-type handler under ``model_types/``.
"""

from __future__ import annotations

from backend.plugins.provider_types.base import (
    ProviderTypeAdapter,
    ProviderTypeConfig,
    ResolvedConnection,
)


class MockProviderType(ProviderTypeAdapter):
    config = ProviderTypeConfig(
        name="mock",
        label="Mock",
        description=(
            "In-process provider that returns random vectors of a fixed "
            "dimension, and reranks by shuffling. No model load and no network "
            "— for fast dry runs and tests, never for judging relevance."
        ),
        type="builtin",
        fields=[],
    )

    def resolve_connection(self) -> ResolvedConnection:
        # In-process: there is nothing to connect to.
        return ResolvedConnection()
