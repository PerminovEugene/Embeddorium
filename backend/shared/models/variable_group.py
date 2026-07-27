from __future__ import annotations

import uuid
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, Field

from backend.shared.models.template import template_arity


class VariableGroup(BaseModel):
    """A reusable, named set of template-variable values.

    Search and Compare queries can be templated with positional placeholders
    (``{{0}}``, ``{{1}}``, …). A VariableGroup binds concrete values to those
    positions ("good", "bad") under a name ("book reviews"), so the same set of
    substitutions can be reused across searches without retyping.

    ``values`` is positional: ``values[0]`` fills ``{{0}}``, ``values[1]`` fills
    ``{{1}}``, and so on.

    Fields
    ------
    id
        Auto-assigned UUID primary key; ``None`` before the row is persisted.
    name
        Human-facing name shown in the picker ("book reviews").
    values
        The ordered substitution values, one per positional placeholder.
    """

    id: Optional[uuid.UUID] = None
    name: str
    values: List[str] = Field(default_factory=list)
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    @property
    def arity(self) -> int:
        """How many placeholder positions this group can fill.

        A group can render any template whose ``arity`` is at most this.
        """
        return len(self.values)

    def can_render(self, text: str) -> bool:
        """Whether this group supplies enough values for *text*'s placeholders."""
        return template_arity(text) <= self.arity
