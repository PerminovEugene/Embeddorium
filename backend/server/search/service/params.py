"""Request-parameter parsing for ``/search`` (re-export).

These validators moved to :mod:`backend.shared.models.search_config` alongside
the config models they feed — the legacy flat shape they parse is also the shape
of older persisted ``searches.search_config`` rows, which the shared read path
has to understand.

This module stays as the server-side entry point so existing imports keep
working. Nothing is defined here — edit the shared module instead.
"""

from __future__ import annotations

from backend.shared.models.search_config import (
    DEFAULT_TOP_K,
    parse_reranker_top_k,
    parse_strategy,
    parse_top_k,
)

__all__ = [
    "DEFAULT_TOP_K",
    "parse_reranker_top_k",
    "parse_strategy",
    "parse_top_k",
]
