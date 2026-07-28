"""HTTP plumbing shared by every MCP tool.

The MCP server is a **thin HTTP client of the Embeddorium FastAPI server**
(``backend/server/main.py``). It imports no ``SqlStore``/``VectorStore`` and
never talks to Postgres, Qdrant or RabbitMQ directly — the FastAPI server owns
all of that, exactly as it does for the React UI.

Two contracts from the server are encoded here so no tool module has to repeat
them:

* **Errors.** FastAPI reports failures as ``{"detail": ...}``; :func:`request`
  surfaces that text in a :class:`ServerError` so the agent sees what the server
  actually said rather than an opaque status code.
* **Pagination.** Every list endpoint answers with ``{items, total, limit,
  offset}`` (``backend/server/common/pagination.py``). :func:`collect` walks
  those pages, mirroring the UI's ``collectAllPages``.
"""

from __future__ import annotations

import os
from typing import Any

import httpx

# Config, read once at import. Hosts/ports are never hardcoded elsewhere.
SERVER_URL = os.environ.get("SERVER_URL", "http://server:8000").rstrip("/")
MCP_PORT = int(os.environ.get("MCP_PORT", "8080"))

# Most calls are local CRUD and answer immediately. Search is the exception:
# embedding the query and — when reranking is on — loading a cross-encoder can
# take far longer than a CRUD round-trip, so callers pass their own budget.
DEFAULT_TIMEOUT = 30.0
SEARCH_TIMEOUT = 180.0

# Page size used when walking a whole collection. Matches the UI's
# collectAllPages default.
_PAGE_SIZE = 200

# One shared client: its connection pool is reused across tool calls.
_client = httpx.Client(base_url=SERVER_URL, timeout=httpx.Timeout(DEFAULT_TIMEOUT))


class ServerError(RuntimeError):
    """A call to the FastAPI server failed.

    Carries a message that surfaces the server's own ``detail`` (for 4xx/5xx)
    or the underlying transport error, so the agent sees exactly what went
    wrong instead of an opaque stack trace.
    """


def _detail(response: httpx.Response) -> str:
    """Best-effort extraction of a human-readable error from a response.

    FastAPI returns ``{"detail": ...}`` on ``HTTPException``; fall back to the
    raw body when the response is not the expected JSON shape.
    """
    try:
        body = response.json()
    except ValueError:
        return response.text.strip() or response.reason_phrase
    if isinstance(body, dict) and "detail" in body:
        return str(body["detail"])
    return str(body)


def request(
    method: str,
    path: str,
    *,
    json: Any | None = None,
    params: dict[str, Any] | None = None,
    timeout: float | None = None,
) -> Any:
    """Issue one HTTP request to the FastAPI server and return the parsed body.

    Raises :class:`ServerError` with the server's ``detail`` on any non-2xx
    response, and on transport failures (server unreachable, timeout). ``None``
    is returned for empty ``204``-style bodies.
    """
    try:
        response = _client.request(
            method,
            path,
            json=json,
            params=params,
            timeout=timeout if timeout is not None else DEFAULT_TIMEOUT,
        )
    except httpx.RequestError as exc:
        raise ServerError(f"Could not reach the Embeddorium server at {SERVER_URL}{path}: {exc}") from exc

    if response.is_error:
        raise ServerError(f"{method} {path} failed ({response.status_code}): {_detail(response)}")

    if not response.content:
        return None
    return response.json()


def collect(path: str, *, params: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """Read every page of a paginated list endpoint as one list.

    The MCP tools deal in bounded collections (providers, datasets, pipelines),
    where returning a truncated page would quietly hide valid choices from the
    agent — the same reasoning behind the UI's ``collectAllPages``.
    """
    items: list[dict[str, Any]] = []
    while True:
        page = request(
            "GET",
            path,
            params={**(params or {}), "limit": _PAGE_SIZE, "offset": len(items)},
        )
        # Tolerate an endpoint that answers with a bare list rather than a page.
        if isinstance(page, list):
            return page
        batch = page.get("items", [])
        items.extend(batch)
        # Stop on a short page as well as on the total, so a row deleted
        # mid-walk cannot turn this into an endless loop.
        if not batch or len(items) >= page.get("total", 0):
            return items
