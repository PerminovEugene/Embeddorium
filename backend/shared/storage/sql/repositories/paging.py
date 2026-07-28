"""SQL helpers for filtered, ordered, paginated repository reads.

The API layer (``backend/server/common/pagination.py``) owns the request/response
vocabulary; this module owns turning that vocabulary into SQL. Repositories map
an API sort key onto a column and hand the statement here, so every paginated
read gets the same three guarantees:

* ``total`` counts the rows matching the *filter*, computed from the same
  statement as the page — the count can never drift from the rows.
* ordering is deterministic. A user-chosen column is always followed by a
  tiebreaker, because ``ORDER BY status`` over a table where 400 rows share a
  status lets Postgres return them in any order it likes, which makes rows
  appear twice (or vanish) as the reader pages through.
* NULLs sort last in both directions, so flipping the direction never greets
  the reader with a screen of blanks. This matches the UI table's own rule.
"""

from __future__ import annotations

from typing import Callable, Mapping, Sequence, TypeVar

from sqlalchemy import ColumnElement, Select, func, or_, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

T = TypeVar("T")

# An API sort key maps to one or more columns: a multi-column entry lets a
# single key order by a computed pair (e.g. "name" -> (name, id)).
SortColumns = Mapping[str, ColumnElement | Sequence[ColumnElement]]


def text_filter(needle: str, *columns: ColumnElement) -> ColumnElement[bool] | None:
    """Case-insensitive "any of these columns contains *needle*" predicate.

    Returns ``None`` for an empty needle so callers can apply it unconditionally
    via :func:`apply_filter` without branching.
    """
    cleaned = needle.strip()
    if not cleaned or not columns:
        return None
    # Escape the LIKE wildcards so a user searching for "foo_bar" or "100%"
    # gets literal matches instead of an accidental pattern.
    escaped = cleaned.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    pattern = f"%{escaped}%"
    return or_(*(column.ilike(pattern, escape="\\") for column in columns))


def apply_filter(stmt: Select[T], predicate: ColumnElement[bool] | None) -> Select[T]:
    """Add *predicate* to *stmt*, or return it unchanged when there is none."""
    return stmt if predicate is None else stmt.where(predicate)


def apply_order(
    stmt: Select[T],
    *,
    columns: SortColumns,
    sort: str | None,
    descending: bool,
    tiebreaker: ColumnElement,
) -> Select[T]:
    """Order *stmt* by the API sort key, falling back to *tiebreaker*.

    An unrecognised key orders by the tiebreaker alone. The API layer already
    rejects unknown keys with a 400, so reaching that branch means the endpoint
    declared a key its repository does not implement — a wiring bug, not user
    input, and one that degrades to a stable order rather than an exception.
    """
    chosen = columns.get(sort) if sort else None
    targets: list[ColumnElement] = []
    if chosen is not None:
        targets.extend(chosen if isinstance(chosen, (list, tuple)) else [chosen])

    ordered = [_direct(column, descending) for column in targets]
    # Always append the tiebreaker unless the caller already sorted by it, so
    # ties resolve identically across pages.
    if not any(column is tiebreaker for column in targets):
        ordered.append(_direct(tiebreaker, descending))
    return stmt.order_by(*ordered)


def _direct(column: ColumnElement, descending: bool) -> ColumnElement:
    return column.desc().nulls_last() if descending else column.asc().nulls_last()


def count_rows(session: Session, stmt: Select) -> int:
    """Count the rows *stmt* would return, ignoring its ordering and window."""
    bare = stmt.order_by(None).limit(None).offset(None)
    return int(session.scalar(select(func.count()).select_from(bare.subquery())) or 0)


def fetch_page(session: Session, stmt: Select, *, limit: int, offset: int) -> tuple[Sequence, int]:
    """Return ``(rows, total)`` for an already-filtered, already-ordered *stmt*.

    The count runs off the same statement, so a filter can never be applied to
    one and forgotten on the other.
    """
    total = count_rows(session, stmt)
    rows = session.scalars(stmt.limit(limit).offset(offset)).all()
    return rows, total


def simple_page(
    engine: Engine,
    entity: type,
    *,
    to_domain: Callable[[object], T],
    limit: int,
    offset: int,
    q: str = "",
    sort: str | None = None,
    descending: bool = True,
    sort_columns: SortColumns,
    tiebreaker: ColumnElement,
    search_columns: Sequence[ColumnElement] = (),
    where: ColumnElement[bool] | None = None,
) -> tuple[list[T], int]:
    """Filter → order → page one table, returning ``(domain_models, total)``.

    Most listings are exactly this: one table, a text filter over a couple of
    columns, a sort key from a fixed map, and a window. Expressing them as a
    declaration keeps the paging rules (matched count, stable tiebreaker, NULLs
    last) identical everywhere instead of re-derived per repository. Reads that
    need joins or computed columns build their own statement and call
    :func:`fetch_page` directly.
    """
    stmt = select(entity)
    stmt = apply_filter(stmt, where)
    stmt = apply_filter(stmt, text_filter(q, *search_columns))
    stmt = apply_order(
        stmt,
        columns=sort_columns,
        sort=sort,
        descending=descending,
        tiebreaker=tiebreaker,
    )
    with Session(engine) as session:
        rows, total = fetch_page(session, stmt, limit=limit, offset=offset)
        return [to_domain(row) for row in rows], total
