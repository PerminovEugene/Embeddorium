from __future__ import annotations

import uuid
from datetime import datetime
from typing import Optional, Sequence

from pydantic import BaseModel

from backend.shared.models.template import (
    is_template,
    placeholder_indices,
    render_template,
    template_arity,
)


class SearchQuery(BaseModel):
    """A reusable information need, independent of any pipeline execution.

    This is the first-class successor to the old ``SearchInput`` (table
    ``search_inputs``, renamed by migration 036). The distinction that matters:

        SearchQuery      - *what the user wants to know*. Stable, reusable,
                           editable, referenced by name.
        Search           - *one execution* of a query against one pipeline with
                           one search configuration. Immutable history.

    The same ``SearchQuery`` is therefore usable in interactive search, saved
    search history, Search Comparison, and as the query side of an Evaluation
    Case — without its text being duplicated into every record that uses it.

    Fields
    ------
    label
        Optional human-facing name ("pricing questions"), independent of
        ``text`` so a query can be renamed without changing what it asks.
    is_saved
        ``True`` for queries the user deliberately created and expects to find
        again; ``False`` for the ad-hoc text of a one-off search launch. Every
        row migrated from ``search_inputs`` is ``False``: those were created
        implicitly by a search, never deliberately saved. They stay fully
        readable in history without cluttering the saved-query picker.
    text
        What the query asks — possibly a *template* carrying positional
        placeholders (``{{0}}``, ``{{1}}``, …) filled in by a ``VariableGroup``.
        The template is what is stored and reused; the rendered string belongs
        to the execution (``Search.rendered_text``), never here. This is why a
        templated query is saveable like any other: the reusable thing is the
        template, not any one of its renderings.
    """

    id: Optional[uuid.UUID] = None
    text: str
    label: Optional[str] = None
    is_saved: bool = False
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    @property
    def display_name(self) -> str:
        """The label when set, otherwise the query text itself."""
        return self.label or self.text

    @property
    def is_template(self) -> bool:
        """Whether this query carries positional placeholders to be filled in."""
        return is_template(self.text)

    @property
    def placeholders(self) -> list[int]:
        """The distinct placeholder positions used, ascending."""
        return placeholder_indices(self.text)

    @property
    def arity(self) -> int:
        """How many values a variable group must supply to render this query."""
        return template_arity(self.text)

    def render(self, values: Optional[Sequence[str]] = None) -> str:
        """The executable text for this query under *values*.

        With no values, a non-template query renders as itself; a template
        without a group raises, because executing a query that still contains
        ``{{0}}`` would search for the placeholder rather than the question.
        """
        return render_template(self.text, values or [])
