"""MCP tool modules, one per domain of the Embeddorium lifecycle.

Importing this package registers every tool on the shared ``FastMCP`` instance
in :mod:`backend.mcp.app` — the modules are imported for that side effect, in
lifecycle order so the tool list reads the way the flow runs.
"""

from __future__ import annotations

from backend.mcp.tools import (  # noqa: F401  (imported for tool registration)
    datasets,
    pipelines,
    providers,
    queries,
    search,
)

__all__ = ["datasets", "pipelines", "providers", "queries", "search"]
