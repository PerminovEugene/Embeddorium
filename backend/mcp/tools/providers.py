"""Provider tools — the ``Providers`` page of the UI, as MCP tools.

A provider is one configured model endpoint: ``{providerType, name, modelType,
config}``. ``modelType`` is the capability it serves — ``embedding`` drives the
``embed_chunks`` actor, ``cross-encoder`` drives search reranking — and the
capability is what every downstream tool selects on.

``config`` is the one payload that stays **snake_case** on the wire: its keys
are the exact field keys the provider-type adapter declares (``url``, ``port``,
``model_name``, ``rerank_path``, ...). Call :func:`list_provider_types` to read
them for a given type rather than guessing.
"""

from __future__ import annotations

from typing import Any

from backend.mcp.app import mcp
from backend.mcp.client import collect, request


@mcp.tool()
def list_provider_types() -> list[dict[str, Any]]:
    """List the provider adapters available, and the config fields each expects.

    Read this before :func:`create_provider`: it is the authoritative source for
    what belongs in that call's ``config`` blob. Each entry carries the adapter's
    ``name`` (what to pass as ``provider_type``), its connection-level ``fields``,
    and a ``modelTypes`` list describing the capabilities it can serve together
    with the extra fields each capability adds (an embedding model type adds
    ``model_name``; a cross-encoder adds ``model_name`` and ``rerank_path``).

    ``supportsModelDiscovery`` tells you whether :func:`discover_models` will
    work for that type.
    """
    return request("GET", "/providers/configs") or []


@mcp.tool()
def discover_models(provider_type: str, config: dict[str, Any]) -> list[dict[str, Any]]:
    """Ask a provider's server which models it is currently serving.

    Takes the connection ``config`` you are about to save rather than a provider
    id, so you can confirm a model tag exists *before* creating the provider —
    the same scan the UI's provider form offers.

    Each result is ``{name, modelTypes, description}``. ``modelTypes`` is what
    the server itself claims: an empty list means it claimed none of the
    capabilities this provider serves, and ``null`` means it did not answer for
    that model at all. Only a *stated* absence rules a model out. Ollama, the
    one provider that implements a scan, flags embedding models — the only
    capability it serves — so its silence is a complete answer there.

    Args:
        provider_type: Adapter name from :func:`list_provider_types`, e.g.
            ``"ollama"``.
        config: The connection blob for that adapter, e.g.
            ``{"url": "http://host.docker.internal", "port": 11434}``.
    """
    return (
        request(
            "POST",
            "/providers/discover-models",
            json={"providerType": provider_type, "config": config},
        )
        or []
    )


@mcp.tool()
def list_providers(model_type: str | None = None) -> list[dict[str, Any]]:
    """List configured providers, optionally narrowed to one capability.

    Args:
        model_type: Capability filter — ``"embedding"`` for providers that can
            build an index, ``"cross-encoder"`` for ones that can rerank search
            results. Omit for all of them.

    Returns:
        ``{id, name, providerType, modelType, config, createdAt}`` per provider.
        Pass an ``id`` to :func:`~backend.mcp.tools.pipelines.create_pipeline`
        (embedding) or :func:`~backend.mcp.tools.search.search` (cross-encoder).
    """
    params = {"modelType": model_type} if model_type else None
    return collect("/providers", params=params)


@mcp.tool()
def create_provider(
    name: str,
    provider_type: str,
    model_type: str,
    config: dict[str, Any],
) -> dict[str, Any]:
    """Create a provider — one model endpoint the rest of the system can use.

    The server resolves ``config`` against the adapter's declared field defaults,
    so a partial blob still persists a complete one; an unknown ``provider_type``
    is rejected. Nothing is contacted at creation time — a bad URL surfaces later,
    when a pipeline probes the model for its vector dimension.

    Args:
        name: Human-readable label, unique only by convention.
        provider_type: Adapter name from :func:`list_provider_types`.
        model_type: The capability this provider serves — ``"embedding"``,
            ``"cross-encoder"``, or another type the adapter declares.
        config: Adapter field values, **snake_case**. For Ollama embedding:
            ``{"url": ..., "port": 11434, "model_name": "mxbai-embed-large:latest"}``.
            For a ``rerank_server`` cross-encoder, add ``"rerank_path"`` (the
            HTTP rerank endpoint, e.g. ``"v1/rerank"``). Note reranking is never
            served by ``ollama`` — Ollama exposes no rerank route.

    Returns:
        The created provider, including its generated ``id``.
    """
    return request(
        "POST",
        "/providers",
        json={
            "name": name,
            "providerType": provider_type,
            "modelType": model_type,
            "config": config,
        },
    )


@mcp.tool()
def delete_provider(provider_id: str) -> dict[str, Any]:
    """Delete a provider by id.

    Pipeline runs already created with it are unaffected: each run stores its own
    provider snapshot, so deleting the row never rewrites an existing index's
    provenance.
    """
    return request("DELETE", f"/providers/{provider_id}")
