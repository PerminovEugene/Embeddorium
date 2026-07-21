from __future__ import annotations

import uuid
from datetime import datetime
from typing import Optional

from pydantic import BaseModel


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
