"""The shared :class:`FastMCP` instance every tool module registers against.

Kept in its own module so ``backend/mcp/tools/*`` can decorate with
``@mcp.tool()`` without importing ``server.py`` (which imports them back). This
module deliberately imports nothing from the package.
"""

from __future__ import annotations

from fastmcp import FastMCP

mcp = FastMCP("Embeddorium")
