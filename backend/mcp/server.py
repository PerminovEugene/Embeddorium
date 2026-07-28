"""Embeddorium MCP server — the RAG lifecycle exposed as agent tools.

This server is a **thin HTTP client of the Embeddorium FastAPI server**
(``backend/server/main.py``). It mirrors, endpoint for endpoint, what the React
UI does, and owns no state of its own: no ``SqlStore``/``VectorStore``, no
Postgres, Qdrant or RabbitMQ connection. See :mod:`backend.mcp.client` for the
HTTP plumbing and ``backend/mcp/tools/`` for the tools themselves.

The lifecycle the tools cover, in order — each page of the UI is one module:

1. **Providers** (``tools/providers.py``) — configure model endpoints: an
   ``embedding`` provider to build an index, a ``cross-encoder`` to rerank.
2. **Datasets** (``tools/datasets.py``) — declare sources, configure crawl and
   parsing, then *prepare* them into canonical documents.
3. **Pipelines** (``tools/pipelines.py``) — chunk and embed a prepared corpus
   into a Qdrant collection.
4. **Queries and variable groups** (``tools/queries.py``) — reusable query
   templates and the positional values that fill them.
5. **Search** (``tools/search.py``) — run the staged retrieval pipeline and
   inspect what each stage produced.

The one ordering constraint worth stating up front: a pipeline indexes an
*already-prepared* corpus and cannot fetch or parse anything itself, so a
dataset must reach ``prepared`` before its pipeline will launch.

Transport is streamable-HTTP bound to ``0.0.0.0`` so agents running in other
containers can connect. Configuration is read once at import from the
environment (see :mod:`backend.mcp.client`):

* ``SERVER_URL`` — base URL of the FastAPI server (default
  ``http://server:8000``).
* ``MCP_PORT`` — port this MCP server listens on (default ``8080``).

Agents connect at ``http://<host>:<MCP_PORT>/mcp``.

Wire-format note: the FastAPI server speaks camelCase on request/response bodies
(``sourceType``, ``datasetId``, ``actorSettings``, ``topK`` ...). Provider
``config`` blobs, chunker settings and dataset preparation configs are the
exceptions and stay snake_case, because their keys are declared by plugins and
stored verbatim. The payloads built here match those contracts exactly.
"""

from __future__ import annotations

import logging

from backend.mcp import tools  # noqa: F401  (imported for tool registration)
from backend.mcp.app import mcp
from backend.mcp.client import MCP_PORT, SERVER_URL

logger = logging.getLogger(__name__)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    logger.info(
        "Starting Embeddorium MCP server on 0.0.0.0:%s (server=%s)",
        MCP_PORT,
        SERVER_URL,
    )
    # streamable-HTTP bound to 0.0.0.0 so agents in other containers can reach
    # it at http://<host>:<MCP_PORT>/mcp.
    mcp.run(transport="streamable-http", host="0.0.0.0", port=MCP_PORT, path="/mcp")
