"""Tests for query templates and their expansion into search executions.

A query may carry positional placeholders (``{{0}}``, ``{{1}}``) that a variable
group fills in. Rendering happens server-side, so these tests pin the two things
that made the previous browser-side design lossy:

* the expansion itself — N templates × M groups, each rendered independently;
* the *attribution* of each execution, which must record the template it came
  from, the group that filled it and the text that actually ran.
"""

from __future__ import annotations

import asyncio
import uuid
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi import HTTPException

from backend.server.search import service
from backend.server.search.schemas import SearchRequest
from backend.server.search.service import _expand_queries, search_db
from backend.shared.models import SearchQuery, VariableGroup
from backend.shared.models.template import (
    TemplateError,
    is_template,
    placeholder_indices,
    render_template,
    template_arity,
)

_RUN_ID = uuid.uuid4()
_CHUNK_ID = uuid.uuid4()
_DOC_ID = uuid.uuid4()
_GROUP_ID = uuid.uuid4()


# --------------------------------------------------------------------------- #
# Rendering
# --------------------------------------------------------------------------- #


def test_positional_values_fill_placeholders_in_written_order():
    assert render_template("1 {{0}} {{1}}", ["a", "b"]) == "1 a b"


def test_placeholders_address_values_by_position_not_by_order_of_appearance():
    """The whole point of positional variables: the same group reorders freely."""
    assert render_template("2 {{1}} {{0}}", ["a", "b"]) == "2 b a"


def test_a_repeated_placeholder_is_substituted_everywhere():
    assert render_template("{{0}} and {{0}}", ["x"]) == "x and x"


def test_inner_whitespace_is_tolerated():
    assert render_template("{{ 0 }}", ["a"]) == "a"


def test_text_without_placeholders_is_returned_unchanged():
    assert render_template("plain query", []) == "plain query"
    assert is_template("plain query") is False


def test_non_numeric_braces_are_literal_text_not_placeholders():
    """Variables are positional, so ``{{foo}}`` is not a placeholder at all."""
    assert is_template("{{foo}}") is False
    assert render_template("{{foo}}", ["a"]) == "{{foo}}"


@pytest.mark.parametrize(
    "text",
    [
        "{{​0}}",  # zero-width space before the digit
        "{{０}}",  # fullwidth digit zero
        "{{٠}}",  # Arabic-Indic digit zero
    ],
)
def test_only_ascii_digits_are_placeholders(text):
    """Kept ASCII-only so the browser preview cannot disagree with the server.

    Python's ``\\d`` matches Unicode decimal digits and JavaScript's does not, so
    a Unicode-digit placeholder would render literally in the preview and then be
    substituted for real by the server — the preview would lie about what ran.
    """
    assert is_template(text) is False
    assert render_template(text, ["a"]) == text


def test_arity_counts_the_highest_position_not_the_distinct_count():
    # Only one placeholder, but it addresses position 3 — so a group needs four
    # values for the substitution to be well-defined.
    assert placeholder_indices("only {{3}}") == [3]
    assert template_arity("only {{3}}") == 4


def test_too_few_values_is_an_error_rather_than_a_literal_placeholder():
    """A silently un-substituted ``{{1}}`` would search for the placeholder."""
    with pytest.raises(TemplateError) as exc:
        render_template("1 {{0}} {{1}}", ["a"])
    assert "{{1}}" in str(exc.value)


def test_extra_values_are_simply_unused():
    assert render_template("{{0}}", ["a", "b", "c"]) == "a"


def test_search_query_exposes_its_own_template_shape():
    query = SearchQuery(text="1 {{0}} {{1}}")
    assert query.is_template is True
    assert query.arity == 2
    assert query.render(["a", "b"]) == "1 a b"


def test_variable_group_reports_whether_it_can_fill_a_template():
    group = VariableGroup(name="book reviews", values=["good", "bad"])
    assert group.arity == 2
    assert group.can_render("{{0}} {{1}}") is True
    assert group.can_render("{{0}} {{1}} {{2}}") is False


# --------------------------------------------------------------------------- #
# Expansion
# --------------------------------------------------------------------------- #


def _source(inputs: list[dict], variable_groups: list[dict] | None = None):
    return SearchRequest(
        configuration={"runId": str(_RUN_ID)},
        source={"inputs": inputs, "variableGroups": variable_groups or []},
    ).source


def test_without_groups_each_input_runs_once_as_written():
    store = MagicMock()
    executions = _expand_queries(store, _source([{"id": "q1", "text": "hello"}]))

    assert [(e.id, e.text, e.group_id) for e in executions] == [("q1", "hello", None)]


def test_two_templates_and_one_group_produce_the_users_two_queries():
    """The worked example: values a/b applied to two differently-ordered templates."""
    store = MagicMock()
    store.variable_groups.get.return_value = VariableGroup(
        id=_GROUP_ID, name="letters", values=["a", "b"]
    )

    executions = _expand_queries(
        store,
        _source(
            [
                {"id": "q1", "text": "1 {{0}} {{1}}"},
                {"id": "q2", "text": "2 {{1}} {{0}}"},
            ],
            [{"id": str(_GROUP_ID)}],
        ),
    )

    assert [e.text for e in executions] == ["1 a b", "2 b a"]
    # Both are attributed to the saved group that produced them.
    assert {e.group_id for e in executions} == {_GROUP_ID}


def test_expansion_is_the_cross_product_of_inputs_and_groups():
    store = MagicMock()
    store.variable_groups.get.side_effect = [
        VariableGroup(id=_GROUP_ID, name="g1", values=["a"]),
        VariableGroup(id=uuid.uuid4(), name="g2", values=["z"]),
    ]

    executions = _expand_queries(
        store,
        _source(
            [{"id": "q1", "text": "x {{0}}"}, {"id": "q2", "text": "y {{0}}"}],
            [{"id": str(_GROUP_ID)}, {"id": str(uuid.uuid4())}],
        ),
    )

    assert [e.text for e in executions] == ["x a", "x z", "y a", "y z"]
    # Ids stay unique across the cross product, since they key the result hits.
    assert len({e.id for e in executions}) == 4


def test_a_saved_group_is_read_from_the_database_not_from_the_request():
    """A stale page must not be able to search with values the group no longer has."""
    store = MagicMock()
    store.variable_groups.get.return_value = VariableGroup(
        id=_GROUP_ID, name="current", values=["fresh"]
    )

    [execution] = _expand_queries(
        store,
        _source(
            [{"id": "q1", "text": "{{0}}"}],
            [{"id": str(_GROUP_ID), "values": ["stale"]}],
        ),
    )

    assert execution.text == "fresh"


def test_an_adhoc_group_renders_but_is_attributed_to_no_group():
    store = MagicMock()

    [execution] = _expand_queries(
        store, _source([{"id": "q1", "text": "{{0}}"}], [{"values": ["once-off"]}])
    )

    assert execution.text == "once-off"
    assert execution.group_id is None
    store.variable_groups.get.assert_not_called()


def test_a_flagged_adhoc_group_joins_the_library_and_is_attributed_to_it():
    """Saving the run saves what it ran with — no separate "save group" step."""
    store = MagicMock()
    store.variable_groups.find_by_values.return_value = None
    saved_id = uuid.uuid4()
    store.variable_groups.create.return_value = VariableGroup(
        id=saved_id, name="once-off", values=["once-off"]
    )

    [execution] = _expand_queries(
        store,
        _source(
            [{"id": "q1", "text": "{{0}}"}],
            [{"values": ["once-off"], "saveGroup": True}],
        ),
        save_groups=True,
    )

    assert execution.group_id == saved_id
    # Named after its values, since naming it is optional.
    assert store.variable_groups.create.call_args.args[0].name == "once-off"


def test_a_flagged_group_reuses_an_existing_one_with_the_same_values():
    """Re-running the same search must not pile up duplicates in the library."""
    store = MagicMock()
    existing_id = uuid.uuid4()
    store.variable_groups.find_by_values.return_value = VariableGroup(
        id=existing_id, name="letters", values=["a"]
    )

    [execution] = _expand_queries(
        store,
        _source(
            [{"id": "q1", "text": "{{0}}"}],
            [{"values": ["a"], "saveGroup": True, "name": "ignored"}],
        ),
        save_groups=True,
    )

    assert execution.group_id == existing_id
    store.variable_groups.create.assert_not_called()


def test_a_flagged_group_is_not_saved_when_the_run_itself_is_not_saved():
    """A trial run nobody keeps must leave nothing behind."""
    store = MagicMock()

    [execution] = _expand_queries(
        store,
        _source(
            [{"id": "q1", "text": "{{0}}"}],
            [{"values": ["once-off"], "saveGroup": True}],
        ),
        save_groups=False,
    )

    assert execution.text == "once-off"
    assert execution.group_id is None
    store.variable_groups.create.assert_not_called()


def test_a_group_that_cannot_be_saved_still_runs_the_search():
    store = MagicMock()
    store.variable_groups.find_by_values.side_effect = RuntimeError("db down")

    [execution] = _expand_queries(
        store,
        _source(
            [{"id": "q1", "text": "{{0}}"}],
            [{"values": ["once-off"], "saveGroup": True}],
        ),
        save_groups=True,
    )

    assert execution.text == "once-off"
    assert execution.group_id is None


def test_a_group_deleted_since_page_load_falls_back_to_the_sent_values():
    """Better to run what the user saw than to fail their search outright."""
    store = MagicMock()
    store.variable_groups.get.return_value = None

    [execution] = _expand_queries(
        store,
        _source(
            [{"id": "q1", "text": "{{0}}"}],
            [{"id": str(_GROUP_ID), "values": ["remembered"]}],
        ),
    )

    assert execution.text == "remembered"
    # No id recorded: there is no longer a group to point at.
    assert execution.group_id is None


def test_a_deleted_group_with_no_fallback_values_is_rejected():
    store = MagicMock()
    store.variable_groups.get.return_value = None

    with pytest.raises(HTTPException) as exc:
        _expand_queries(
            store, _source([{"id": "q1", "text": "{{0}}"}], [{"id": str(_GROUP_ID)}])
        )

    assert exc.value.status_code == 400


def test_a_template_the_group_cannot_fill_is_a_400():
    store = MagicMock()
    store.variable_groups.get.return_value = VariableGroup(
        id=_GROUP_ID, name="short", values=["only-one"]
    )

    with pytest.raises(HTTPException) as exc:
        _expand_queries(
            store,
            _source(
                [{"id": "q1", "text": "{{0}} {{1}}"}], [{"id": str(_GROUP_ID)}]
            ),
        )

    assert exc.value.status_code == 400
    assert "{{1}}" in exc.value.detail


# --------------------------------------------------------------------------- #
# Persistence of a templated execution
# --------------------------------------------------------------------------- #


def _make_run() -> SimpleNamespace:
    return SimpleNamespace(
        id=_RUN_ID,
        dataset={"name": "docs-dataset"},
        actor_configs={
            "vector_store": {"collection": "col-a"},
            "embed_chunks": {"provider": {"provider_type": "mock", "model": "m1"}},
        },
    )


def _make_chunk() -> SimpleNamespace:
    return SimpleNamespace(
        id=_CHUNK_ID,
        document_id=_DOC_ID,
        chunk_index=0,
        text="chunk body",
        document=SimpleNamespace(source_url="http://example/doc"),
    )


def _patch_common(monkeypatch):
    monkeypatch.setattr(service, "get_pipeline_run", lambda store, run_id: _make_run())

    async def _fake_embeddings(_type, _model_type, _values, texts):
        return [[0.1, 0.2] for _ in texts]

    monkeypatch.setattr(service, "get_embeddings", _fake_embeddings)
    fake_store = MagicMock()
    fake_store.search.return_value = [
        {
            "score": 0.9,
            "chunk_id": str(_CHUNK_ID),
            "document_id": str(_DOC_ID),
            "chunk_index": 0,
        }
    ]
    monkeypatch.setattr(service, "VectorStore", lambda **kwargs: fake_store)


def test_a_templated_execution_records_template_group_and_rendered_text(monkeypatch):
    """The three-part attribution the old browser-side rendering threw away."""
    _patch_common(monkeypatch)
    store = MagicMock()
    store.chunks.get_many.return_value = [_make_chunk()]
    store.variable_groups.get.return_value = VariableGroup(
        id=_GROUP_ID, name="letters", values=["a", "b"]
    )
    saved_query = SearchQuery(id=uuid.uuid4(), text="1 {{0}} {{1}}", is_saved=True)
    store.search_queries.create.return_value = saved_query

    asyncio.run(
        search_db(
            store,
            MagicMock(),
            SearchRequest(
                configuration={"runId": str(_RUN_ID), "topK": 5},
                source={
                    "inputs": [{"id": "q1", "text": "1 {{0}} {{1}}"}],
                    "variableGroups": [{"id": str(_GROUP_ID)}],
                },
            ),
        )
    )

    [saved] = [call.args[0] for call in store.searches.create.call_args_list]
    assert saved.rendered_text == "1 a b"
    assert saved.variable_group_id == _GROUP_ID
    assert saved.query_id == saved_query.id


def test_saving_a_templated_query_stores_the_template_not_a_rendering(monkeypatch):
    """Saving "1 a b" would pin the query to one substitution; the template is
    what is reusable."""
    _patch_common(monkeypatch)
    store = MagicMock()
    store.chunks.get_many.return_value = [_make_chunk()]
    store.variable_groups.get.return_value = VariableGroup(
        id=_GROUP_ID, name="letters", values=["a", "b"]
    )
    store.search_queries.find_saved_by_text.return_value = None
    store.search_queries.create.return_value = SearchQuery(
        id=uuid.uuid4(), text="1 {{0}} {{1}}", is_saved=True
    )

    asyncio.run(
        search_db(
            store,
            MagicMock(),
            SearchRequest(
                configuration={"runId": str(_RUN_ID), "topK": 5},
                source={
                    "inputs": [
                        {
                            "id": "q1",
                            "text": "1 {{0}} {{1}}",
                            "saveQuery": True,
                            "queryLabel": "worked example",
                        }
                    ],
                    "variableGroups": [{"id": str(_GROUP_ID)}],
                },
            ),
        )
    )

    created = store.search_queries.create.call_args.args[0]
    assert created.text == "1 {{0}} {{1}}"
    assert created.is_saved is True


def test_the_response_reports_what_each_execution_ran(monkeypatch):
    """The caller reads rendered text off the response instead of re-deriving it
    by parsing a delimiter-joined id."""
    _patch_common(monkeypatch)
    store = MagicMock()
    store.chunks.get_many.return_value = [_make_chunk()]
    store.variable_groups.get.return_value = VariableGroup(
        id=_GROUP_ID, name="letters", values=["a", "b"]
    )
    store.search_queries.create.return_value = SearchQuery(id=uuid.uuid4(), text="t")

    response = asyncio.run(
        search_db(
            store,
            MagicMock(),
            SearchRequest(
                configuration={"runId": str(_RUN_ID), "topK": 5},
                source={
                    "inputs": [
                        {"id": "q1", "text": "1 {{0}} {{1}}"},
                        {"id": "q2", "text": "2 {{1}} {{0}}"},
                    ],
                    "variableGroups": [{"id": str(_GROUP_ID)}],
                },
            ),
        )
    )

    executions = {e["id"]: e for e in response["executions"]}
    assert {e["renderedText"] for e in executions.values()} == {"1 a b", "2 b a"}
    # Every hit's source_id resolves to an execution.
    for hit in response["results"]:
        assert hit["source_id"] in executions
    assert all(e["variableGroupId"] == str(_GROUP_ID) for e in executions.values())
