"""Tests for the shared pagination module (``backend/server/common``).

These cover the contract every list endpoint now depends on: the request is
validated before a repository sees it, and the response always reports the
matched total rather than the size of the page.
"""

from __future__ import annotations

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel

from backend.server.common import Page, PageParams, page_params, paginate

_app = FastAPI()

_params = page_params(
    default_limit=2,
    max_limit=5,
    sortable=("name", "createdAt"),
    default_sort="createdAt",
)


class _Row(BaseModel):
    name: str


@_app.get("/rows", response_model=Page[_Row], response_model_by_alias=True)
async def _rows(params: PageParams = Depends(_params)) -> Page[_Row]:
    rows = [_Row(name=f"row-{i}") for i in range(10)]
    return paginate(rows, params)


@_app.get("/echo")
async def _echo(params: PageParams = Depends(_params)) -> dict:
    return {"limit": params.limit, "offset": params.offset, "q": params.q, "sort": params.sort, "dir": params.dir}


client = TestClient(_app)


def test_defaults_come_from_the_endpoint_declaration():
    body = client.get("/echo").json()
    assert body == {"limit": 2, "offset": 0, "q": "", "sort": "createdAt", "dir": "desc"}


def test_total_counts_every_match_not_the_page():
    body = client.get("/rows?limit=3&offset=6").json()
    assert body["total"] == 10
    assert [row["name"] for row in body["items"]] == ["row-6", "row-7", "row-8"]
    assert body["limit"] == 3
    assert body["offset"] == 6


def test_an_offset_past_the_end_is_an_empty_page_not_an_error():
    """Deleting rows while someone is on the last page must not 500 them."""
    body = client.get("/rows?offset=99").json()
    assert body["items"] == []
    assert body["total"] == 10


def test_limit_is_capped_by_the_endpoint():
    assert client.get("/rows?limit=6").status_code == 422
    assert client.get("/rows?limit=0").status_code == 422
    assert client.get("/rows?offset=-1").status_code == 422


def test_unknown_sort_key_is_rejected():
    """A 400 rather than a silent fallback: wrong order is worse than an error."""
    res = client.get("/rows?sort=nope")
    assert res.status_code == 400
    assert "nope" in res.json()["detail"]


def test_declared_sort_key_and_direction_are_accepted():
    body = client.get("/echo?sort=name&dir=asc").json()
    assert body["sort"] == "name"
    assert body["dir"] == "asc"


def test_query_text_is_trimmed():
    assert client.get("/echo?q=%20%20spaced%20%20").json()["q"] == "spaced"


def test_page_params_reject_a_default_sort_outside_the_sortable_set():
    """A wiring mistake fails at import, not on the first request."""
    try:
        page_params(sortable=("name",), default_sort="missing")
    except ValueError as exc:
        assert "missing" in str(exc)
    else:
        raise AssertionError("expected a ValueError")
