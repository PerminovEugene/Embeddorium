"""Tests for the ``/variable-groups`` CRUD endpoints.

Uses FastAPI's TestClient against the real router (no live DB): the shared
``SqlStore`` is supplied via a ``get_sql_store`` dependency override so every
handler receives a MagicMock store.
"""

from __future__ import annotations

import uuid
from contextlib import contextmanager
from unittest.mock import MagicMock

from fastapi import FastAPI
from fastapi.testclient import TestClient

from backend.server.dependencies import get_sql_store
from backend.server.variable_groups.router import router
from backend.shared.models import VariableGroup, default_group_name

_app = FastAPI()
_app.include_router(router)
client = TestClient(_app)


@contextmanager
def _override_store(store: MagicMock):
    _app.dependency_overrides[get_sql_store] = lambda: store
    try:
        yield
    finally:
        _app.dependency_overrides.pop(get_sql_store, None)


_GROUP_ID = uuid.uuid4()


def _make_group() -> VariableGroup:
    return VariableGroup(id=_GROUP_ID, name="book reviews", values=["good", "bad"])


def test_list_variable_groups_returns_camelcase():
    store = MagicMock()
    store.variable_groups.page.return_value = ([_make_group()], 1)
    with _override_store(store):
        res = client.get("/variable-groups")

    assert res.status_code == 200
    body = res.json()
    assert body["total"] == 1
    [item] = body["items"]
    assert item["id"] == str(_GROUP_ID)
    assert item["name"] == "book reviews"
    assert item["values"] == ["good", "bad"]


def test_list_variable_groups_passes_paging_to_the_repository():
    store = MagicMock()
    store.variable_groups.page.return_value = ([], 0)
    with _override_store(store):
        res = client.get("/variable-groups?limit=10&offset=20&q=book&sort=name&dir=asc")

    assert res.status_code == 200
    assert res.json() == {"items": [], "total": 0, "limit": 10, "offset": 20}
    store.variable_groups.page.assert_called_once_with(
        limit=10, offset=20, q="book", sort="name", descending=False
    )


def test_list_variable_groups_rejects_an_unknown_sort_key():
    """An unknown key is a 400, not a silent fall back to the default order."""
    store = MagicMock()
    with _override_store(store):
        res = client.get("/variable-groups?sort=values")

    assert res.status_code == 400
    store.variable_groups.page.assert_not_called()


def test_create_variable_group_persists_values():
    store = MagicMock()
    store.variable_groups.create.side_effect = lambda g: g.model_copy(
        update={"id": _GROUP_ID}
    )
    with _override_store(store):
        res = client.post(
            "/variable-groups",
            json={"name": "book reviews", "values": ["good", "bad"]},
        )

    assert res.status_code == 200
    assert res.json()["values"] == ["good", "bad"]
    created = store.variable_groups.create.call_args.args[0]
    assert created.name == "book reviews"
    assert created.values == ["good", "bad"]


def test_create_rejects_blank_name():
    store = MagicMock()
    with _override_store(store):
        res = client.post("/variable-groups", json={"name": "  ", "values": []})

    assert res.status_code == 400
    store.variable_groups.create.assert_not_called()


def test_update_unknown_group_returns_404():
    store = MagicMock()
    store.variable_groups.update.return_value = None
    with _override_store(store):
        res = client.put(
            f"/variable-groups/{uuid.uuid4()}",
            json={"name": "x", "values": []},
        )

    assert res.status_code == 404


def test_delete_variable_group():
    store = MagicMock()
    store.variable_groups.delete.return_value = True
    with _override_store(store):
        res = client.delete(f"/variable-groups/{_GROUP_ID}")

    assert res.status_code == 200
    assert res.json() == {"status": "deleted"}
    store.variable_groups.delete.assert_called_once_with(_GROUP_ID)


def test_delete_unknown_group_returns_404():
    store = MagicMock()
    store.variable_groups.delete.return_value = False
    with _override_store(store):
        res = client.delete(f"/variable-groups/{uuid.uuid4()}")

    assert res.status_code == 404


# --------------------------------------------------------------------------- #
# Fallback naming
# --------------------------------------------------------------------------- #


def test_a_group_saved_without_a_name_is_named_after_its_values():
    """Naming is optional where a group is saved as a side effect of a search."""
    assert default_group_name(["good", "bad"]) == "good, bad"


def test_blank_values_do_not_leak_into_the_derived_name():
    assert default_group_name(["  good ", "", "  "]) == "good"


def test_a_group_with_nothing_to_name_it_after_still_gets_a_name():
    assert default_group_name([]) == "Untitled group"


def test_a_long_derived_name_is_elided_rather_than_filling_the_picker():
    name = default_group_name(["x" * 40, "y" * 40])

    assert len(name) <= 60
    assert name.endswith("…")
