"""Search-query and variable-group tools — the reusable inputs to a search.

Two small domains that exist so a search is reproducible rather than a one-off
string:

**Search Query** — a reusable question. Crucially it stores the *template*, with
its placeholders intact: saving ``"how do I learn {{0}}?"`` once lets it be
re-run against any set of values, whereas saving the rendered text would pin it
to a single substitution. Executions reference the query by identity, which is
what lets Search Comparison and Evaluation line up runs of "the same question"
across different pipelines.

**Variable Group** — a named, *positional* set of values: ``values[0]`` fills
``{{0}}``, ``values[1]`` fills ``{{1}}``, and so on. Substitution happens
server-side at search time, so the execution records which group produced the
text that ran.

A search request takes N templates and M groups and runs all N x M combinations.
A template that asks for a position its group does not supply is rejected —
never executed with a literal ``{{2}}`` still in it, which would search for the
placeholder and return confident, wrong results.
"""

from __future__ import annotations

from typing import Any

from backend.mcp.app import mcp
from backend.mcp.client import collect, request


@mcp.tool()
def list_search_queries(saved_only: bool = True) -> list[dict[str, Any]]:
    """List reusable search queries.

    Args:
        saved_only: Default true. Every search launch also writes an *unsaved*
            query row so history keeps working; those are execution history, not
            a reusable library. Pass false to see them too.

    Returns:
        ``{id, text, label, isSaved, createdAt, updatedAt}`` per query. ``text``
        is the template, placeholders intact.
    """
    return collect("/search-queries", params={"savedOnly": str(saved_only).lower()})


@mcp.tool()
def create_search_query(text: str, label: str | None = None) -> dict[str, Any]:
    """Save a reusable query. An identical saved query is reused, not duplicated.

    Args:
        text: The query **template**. May contain positional placeholders
            ``{{0}}``, ``{{1}}``, … to be filled by a variable group. Save the
            template, not a rendered version of it.
        label: Optional short name for pickers and reports.

    Returns:
        The saved query, including its ``id`` — pass it to
        :func:`~backend.mcp.tools.search.search` as a ``query_id`` to attribute
        the execution to this query.
    """
    return request("POST", "/search-queries", json={"text": text, "label": label})


@mcp.tool()
def delete_search_query(query_id: str) -> dict[str, Any]:
    """Delete a saved query.

    Refused while evaluation cases still reference it — the server explains what
    is holding it.
    """
    return request("DELETE", f"/search-queries/{query_id}")


@mcp.tool()
def list_variable_groups() -> list[dict[str, Any]]:
    """List saved variable groups.

    Returns ``{id, name, values, createdAt, updatedAt}`` per group, where
    ``values`` is positional: index 0 fills ``{{0}}``.
    """
    return collect("/variable-groups")


@mcp.tool()
def create_variable_group(name: str, values: list[str]) -> dict[str, Any]:
    """Save a named, positional set of template values.

    Args:
        name: Label for the group, e.g. ``"roadmap topics"``.
        values: Ordered values. ``values[0]`` fills ``{{0}}`` in every query
            template it is applied to, ``values[1]`` fills ``{{1}}``, and so on.

    Returns:
        The saved group, including its ``id``. Pass ids to
        :func:`~backend.mcp.tools.search.search` as ``variable_group_ids``; a
        saved group's values are re-read from the database at search time, so
        the stored group stays the single source of truth.
    """
    return request("POST", "/variable-groups", json={"name": name, "values": values})


@mcp.tool()
def delete_variable_group(group_id: str) -> dict[str, Any]:
    """Delete a saved variable group.

    Past executions keep their immutable rendered text; only the reusable group
    is removed.
    """
    return request("DELETE", f"/variable-groups/{group_id}")
