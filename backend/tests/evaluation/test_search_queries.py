"""Tests for the Search Query domain and its migration from SearchInput.

Two properties matter most here: a saved query is reusable across interactive
search and evaluation, and the promotion of ``search_inputs`` to
``search_queries`` loses nothing.
"""

from __future__ import annotations

import uuid
from types import SimpleNamespace

from backend.server.search.service import _resolve_query
from backend.shared.models import Search, SearchQuery
from backend.shared.storage.sql.model_to_dto import _to_search, _to_search_query


def _request_item(text, *, query_id=None, save_query=False, query_label=None):
    """Mimic the TextItem a /search request carries."""
    return SimpleNamespace(
        id="q1",
        text=text,
        query_id=query_id,
        save_query=save_query,
        query_label=query_label,
    )


def test_a_saved_query_can_be_created_and_reused_in_interactive_search(store):
    """Requirement 1."""
    saved = store.search_queries.create(
        SearchQuery(text="what is a widget?", label="widgets", is_saved=True)
    )

    resolved = _resolve_query(
        store, _request_item("what is a widget?", query_id=saved.id)
    )

    assert resolved.id == saved.id
    assert resolved.is_saved is True
    # Reusing a query must not create a second row for the same information need.
    assert len(store.search_queries.rows) == 1


def test_inline_save_reuses_an_existing_saved_query_with_the_same_text(store):
    """Saving the same question twice must not litter the picker with duplicates."""
    first = _resolve_query(store, _request_item("pricing?", save_query=True))
    second = _resolve_query(store, _request_item("pricing?", save_query=True))

    assert first.id == second.id
    assert len(store.search_queries.rows) == 1


def test_an_ad_hoc_search_records_an_unsaved_query(store):
    """History keeps working exactly as before, without polluting the library."""
    resolved = _resolve_query(store, _request_item("one-off question"))

    assert resolved.is_saved is False
    assert store.search_queries.list_recent(saved_only=True) == []
    assert len(store.search_queries.list_recent()) == 1


def test_a_deleted_query_falls_back_to_ad_hoc_instead_of_failing_the_search(store):
    """A query removed between page load and search must not break the user's
    search; the execution is simply recorded as ad-hoc."""
    resolved = _resolve_query(
        store, _request_item("still searchable", query_id=uuid.uuid4())
    )

    assert resolved is not None
    assert resolved.is_saved is False
    assert resolved.text == "still searchable"


def test_legacy_search_input_rows_map_onto_the_query_model_without_loss():
    """Requirement 2: rows migrated from ``search_inputs`` keep their id, text
    and timestamp, and are marked unsaved (they were created implicitly)."""
    legacy_id = uuid.uuid4()
    legacy_row = SimpleNamespace(
        id=legacy_id,
        text="a query typed months ago",
        # Columns added by migration 036 with their DB defaults.
        label=None,
        is_saved=False,
        created_at=None,
        updated_at=None,
    )

    query = _to_search_query(legacy_row)

    assert query.id == legacy_id
    assert query.text == "a query typed months ago"
    assert query.is_saved is False
    # display_name falls back to the text when no label was ever set.
    assert query.display_name == "a query typed months ago"


def test_a_historical_execution_stays_readable_after_its_query_is_deleted():
    """ON DELETE SET NULL plus the text snapshot keeps history inspectable."""
    orm_row = SimpleNamespace(
        id=uuid.uuid4(),
        pipeline_id=uuid.uuid4(),
        query_id=None,  # the query has been deleted
        variable_group_id=None,
        rendered_text="what did I originally ask?",
        search_config={"top_n": 5},
        results=[{"chunkId": "c1"}],
        stages=None,
        created_at=None,
    )

    search = _to_search(orm_row)

    assert search.query_id is None
    assert search.rendered_text == "what did I originally ask?"
    # The legacy flat config is migrated on read rather than rejected.
    assert search.search_config.top_k == 5
    assert search.results == [{"chunkId": "c1"}]


def test_editing_a_query_does_not_change_past_execution_snapshots(store):
    """The snapshot is written at execution time and never updated."""
    query = store.search_queries.create(SearchQuery(text="original", is_saved=True))
    store.searches.create(
        Search(pipeline_id=uuid.uuid4(), query_id=query.id, rendered_text="original")
    )

    store.search_queries.update(
        query.id, query.model_copy(update={"text": "edited afterwards"})
    )

    [execution] = store.searches.rows
    assert execution.rendered_text == "original"
    assert store.search_queries.get(query.id).text == "edited afterwards"
