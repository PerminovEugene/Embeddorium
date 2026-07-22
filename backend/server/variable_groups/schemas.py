"""API schemas for the ``/variable-groups`` endpoints (camelCase on the wire)."""

from __future__ import annotations

import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

from backend.shared.models import VariableGroup


class _CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class VariableGroupIn(_CamelModel):
    name: str
    # Positional substitution values: values[0] fills {{0}}, values[1] {{1}}, …
    values: list[str] = []


class VariableGroupOut(_CamelModel):
    id: uuid.UUID
    name: str
    values: list[str]
    created_at: datetime | None = None
    updated_at: datetime | None = None


def group_to_out(group: VariableGroup) -> VariableGroupOut:
    return VariableGroupOut(
        id=group.id,
        name=group.name,
        values=list(group.values),
        created_at=group.created_at,
        updated_at=group.updated_at,
    )
