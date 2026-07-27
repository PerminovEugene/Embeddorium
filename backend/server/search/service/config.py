"""Stage-based search pipeline configuration (re-export).

The configuration models and their parsing moved to
:mod:`backend.shared.models.search_config` when ``Search.search_config`` became
a typed field: a persisted execution stores its configuration, and
``backend/shared`` cannot import from ``backend/server``.

This module stays as the server-side entry point so the search service, the
evaluation runner and the existing tests keep importing from where they always
have. Nothing is defined here — edit the shared module instead.
"""

from __future__ import annotations

from backend.shared.models.search_config import (
    DEFAULT_RANK_CONSTANT,
    DEFAULT_TOP_K,
    FusionConfig,
    FusionParameters,
    FusionStrategy,
    KeywordRetriever,
    Normalization,
    OutputConfig,
    RerankingConfig,
    RetrievalConfig,
    RetrievalMode,
    SearchConfigError,
    SearchPipelineConfig,
    VectorRetriever,
    coerce_config,
    parse_config,
    validate_config,
)

__all__ = [
    "DEFAULT_RANK_CONSTANT",
    "DEFAULT_TOP_K",
    "FusionConfig",
    "FusionParameters",
    "FusionStrategy",
    "KeywordRetriever",
    "Normalization",
    "OutputConfig",
    "RerankingConfig",
    "RetrievalConfig",
    "RetrievalMode",
    "SearchConfigError",
    "SearchPipelineConfig",
    "VectorRetriever",
    "coerce_config",
    "parse_config",
    "validate_config",
]
