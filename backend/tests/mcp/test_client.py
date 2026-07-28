"""Tests for the MCP server's HTTP plumbing (``backend/mcp/client.py``).

The two contracts every tool depends on: a failed call carries the server's own
``detail`` text, and a list endpoint's ``{items, total, limit, offset}`` envelope
is walked to completion rather than read as a bare list.
"""

from __future__ import annotations

import httpx
import pytest

from backend.mcp import client as mcp_client


def _stub(monkeypatch, handler) -> None:
    """Point the module-level client at an in-memory transport."""
    monkeypatch.setattr(
        mcp_client,
        "_client",
        httpx.Client(transport=httpx.MockTransport(handler), base_url="http://server"),
    )


def test_request_surfaces_the_servers_detail(monkeypatch):
    def handler(_request):
        return httpx.Response(409, json={"detail": "Dataset 'x' is not prepared"})

    _stub(monkeypatch, handler)

    with pytest.raises(mcp_client.ServerError) as exc:
        mcp_client.request("POST", "/pipeline-runs/1/launch")

    # The agent must see what the server said, not just the status code.
    assert "Dataset 'x' is not prepared" in str(exc.value)
    assert "409" in str(exc.value)


def test_request_survives_a_non_json_error_body(monkeypatch):
    _stub(monkeypatch, lambda _r: httpx.Response(502, text="Bad Gateway"))

    with pytest.raises(mcp_client.ServerError, match="Bad Gateway"):
        mcp_client.request("GET", "/providers")


def test_request_reports_an_unreachable_server(monkeypatch):
    def handler(_request):
        raise httpx.ConnectError("connection refused")

    _stub(monkeypatch, handler)

    with pytest.raises(mcp_client.ServerError, match="Could not reach"):
        mcp_client.request("GET", "/providers")


def test_request_returns_none_for_an_empty_body(monkeypatch):
    _stub(monkeypatch, lambda _r: httpx.Response(204))

    assert mcp_client.request("DELETE", "/providers/1") is None


def test_collect_walks_every_page(monkeypatch):
    """The regression that broke the pre-pagination tools: a list endpoint
    answers with an envelope, and iterating it directly yields dict *keys*."""
    rows = [{"id": str(i)} for i in range(450)]

    def handler(request):
        offset = int(request.url.params["offset"])
        limit = int(request.url.params["limit"])
        return httpx.Response(
            200,
            json={
                "items": rows[offset : offset + limit],
                "total": len(rows),
                "limit": limit,
                "offset": offset,
            },
        )

    _stub(monkeypatch, handler)

    assert mcp_client.collect("/providers") == rows


def test_collect_stops_on_a_short_page(monkeypatch):
    """A row deleted mid-walk leaves `total` ahead of what is returned; the walk
    must terminate rather than request the same empty tail forever."""
    calls: list[int] = []

    def handler(request):
        offset = int(request.url.params["offset"])
        calls.append(offset)
        # Claims more rows than it will ever hand out.
        return httpx.Response(
            200,
            json={"items": [] if offset else [{"id": "1"}], "total": 99, "limit": 200, "offset": offset},
        )

    _stub(monkeypatch, handler)

    assert mcp_client.collect("/datasets") == [{"id": "1"}]
    assert len(calls) == 2


def test_collect_forwards_a_filter_param(monkeypatch):
    seen: dict = {}

    def handler(request):
        seen.update(request.url.params)
        return httpx.Response(200, json={"items": [], "total": 0, "limit": 200, "offset": 0})

    _stub(monkeypatch, handler)
    mcp_client.collect("/providers", params={"modelType": "embedding"})

    assert seen["modelType"] == "embedding"
