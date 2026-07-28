"""Embeddorium MCP server package.

Exposes the full RAG lifecycle — providers → dataset preparation → indexing →
staged search — as MCP tools for external agents. The server is a thin HTTP
client of the FastAPI server, mirroring how the React UI drives the same
endpoints; it never touches Postgres/Qdrant/RabbitMQ directly.

See ``backend/mcp/server.py`` for the entry point and ``docs/mcp-server.md`` for
the usage guide.
"""
