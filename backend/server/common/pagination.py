"""Shared pagination for the read APIs under ``backend/server``.

Every list endpoint that can grow without bound speaks the same dialect:

* request — ``limit``/``offset`` plus optional ``q`` (free-text filter) and
  ``sort``/``dir`` (ordering). Endpoints declare which sort keys they accept, so
  an unknown key is a 400 rather than a silently ignored parameter.
* response — a :class:`Page`, i.e. ``{items, total, limit, offset}`` in
  camelCase. ``total`` always counts the rows matching ``q``, not the table, so
  the UI can render "showing 1–50 of 1 284 matches" without a second request.

Filtering and ordering deliberately live on the server: paging a list the client
filtered locally would drop matches that happen to fall outside the current
page. Repositories therefore take ``q``/``sort``/``dir`` down to SQL (see
``backend/shared/storage/sql/repositories/paging.py``) instead of the router
slicing an already-materialised list.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, Generic, Literal, Sequence, TypeVar

from fastapi import HTTPException, Query
from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

T = TypeVar("T")

# Page size defaults. Endpoints may lower the cap (an expensive per-row read
# such as "measure every document's text length" wants a smaller ceiling), but
# nothing may exceed MAX_LIMIT: an unbounded page is the bug this module exists
# to prevent.
DEFAULT_LIMIT = 50
MAX_LIMIT = 200

SortDir = Literal["asc", "desc"]


@dataclass(frozen=True, slots=True)
class PageParams:
    """A validated pagination request.

    ``sort`` is always either ``None`` or one of the keys the endpoint declared
    as sortable — handlers and repositories can trust it without re-checking,
    which is what keeps the value safe to map onto a SQL ``ORDER BY``.
    """

    limit: int
    offset: int
    q: str = ""
    sort: str | None = None
    dir: SortDir = "desc"

    @property
    def descending(self) -> bool:
        return self.dir == "desc"

    def slice(self, items: Sequence[T]) -> list[T]:
        """Apply this page window to an already-ordered in-memory sequence."""
        return list(items[self.offset : self.offset + self.limit])


class Page(BaseModel, Generic[T]):
    """One page of results plus the totals the UI needs to render controls."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    items: list[T]
    # Rows matching the request's filter across all pages — not len(items).
    total: int
    limit: int
    offset: int

    @classmethod
    def of(cls, items: Sequence[T], total: int, params: PageParams) -> "Page[T]":
        """Build a page from a repository's (rows, total) pair."""
        return cls(items=list(items), total=total, limit=params.limit, offset=params.offset)


def paginate(items: Sequence[T], params: PageParams) -> Page[T]:
    """Page an in-memory sequence that is already filtered and ordered.

    For endpoints whose rows come from a plugin registry or the filesystem
    rather than SQL, where there is nothing to push down and the full set is
    small and cheap to build.
    """
    return Page(items=params.slice(items), total=len(items), limit=params.limit, offset=params.offset)


def page_params(
    *,
    default_limit: int = DEFAULT_LIMIT,
    max_limit: int = MAX_LIMIT,
    sortable: Sequence[str] = (),
    default_sort: str | None = None,
    default_dir: SortDir = "desc",
    searchable: bool = True,
) -> Callable[..., PageParams]:
    """Build a FastAPI dependency yielding :class:`PageParams`.

    Each endpoint declares its own ``sortable`` keys, which are the API's
    vocabulary — repositories map them onto columns. Passing a key outside that
    set fails with 400 instead of falling back to the default ordering, so a UI
    bug (or a renamed column) surfaces immediately rather than quietly returning
    rows in the wrong order.
    """
    if default_sort is not None and default_sort not in sortable:
        raise ValueError(f"default_sort {default_sort!r} is not in sortable {tuple(sortable)!r}")

    allowed = tuple(sortable)
    sort_description = f"Sort key. One of: {', '.join(allowed)}." if allowed else "Sorting is not supported here."

    def dependency(
        limit: int = Query(default_limit, ge=1, le=max_limit, description="Rows per page."),
        offset: int = Query(0, ge=0, description="Rows to skip before this page."),
        q: str = Query("", description="Case-insensitive free-text filter."),
        sort: str | None = Query(None, description=sort_description),
        sort_dir: SortDir = Query(default_dir, alias="dir", description="Sort direction."),
    ) -> PageParams:
        if sort is not None and sort not in allowed:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Unknown sort key {sort!r}. Expected one of: {', '.join(allowed)}."
                    if allowed
                    else f"Unknown sort key {sort!r}. This endpoint does not support sorting."
                ),
            )
        return PageParams(
            limit=limit,
            offset=offset,
            q=q.strip() if searchable else "",
            sort=sort or default_sort,
            dir=sort_dir,
        )

    return dependency
