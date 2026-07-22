"""Route handlers for the ``/variable-groups`` endpoints.

A variable group is a reusable, named set of positional template values
(``{{0}}``, ``{{1}}``, …) that Search/Compare queries can be filled with, so a
user can save a substitution set once ("book reviews" → good, bad) and reuse it
across searches.
"""

import uuid

from fastapi import APIRouter, Depends, HTTPException

from backend.server.dependencies import get_sql_store
from backend.server.variable_groups.schemas import (
    VariableGroupIn,
    VariableGroupOut,
    group_to_out,
)
from backend.shared.models import VariableGroup
from backend.shared.storage.sql.sql_store import SqlStore

router = APIRouter(tags=["variable-groups"])


@router.get(
    "/variable-groups",
    response_model=list[VariableGroupOut],
    response_model_by_alias=True,
)
async def list_variable_groups(store: SqlStore = Depends(get_sql_store)):
    """List saved variable groups, newest first."""
    return [group_to_out(g) for g in store.variable_groups.list_recent()]


@router.post(
    "/variable-groups",
    response_model=VariableGroupOut,
    response_model_by_alias=True,
)
async def create_variable_group(
    payload: VariableGroupIn, store: SqlStore = Depends(get_sql_store)
):
    if not payload.name.strip():
        raise HTTPException(status_code=400, detail="A group name is required")
    created = store.variable_groups.create(
        VariableGroup(name=payload.name.strip(), values=payload.values)
    )
    return group_to_out(created)


@router.get(
    "/variable-groups/{group_id}",
    response_model=VariableGroupOut,
    response_model_by_alias=True,
)
async def get_variable_group(
    group_id: uuid.UUID, store: SqlStore = Depends(get_sql_store)
):
    group = store.variable_groups.get(group_id)
    if group is None:
        raise HTTPException(status_code=404, detail="Variable group not found")
    return group_to_out(group)


@router.put(
    "/variable-groups/{group_id}",
    response_model=VariableGroupOut,
    response_model_by_alias=True,
)
async def update_variable_group(
    group_id: uuid.UUID,
    payload: VariableGroupIn,
    store: SqlStore = Depends(get_sql_store),
):
    if not payload.name.strip():
        raise HTTPException(status_code=400, detail="A group name is required")
    updated = store.variable_groups.update(
        group_id, VariableGroup(name=payload.name.strip(), values=payload.values)
    )
    if updated is None:
        raise HTTPException(status_code=404, detail="Variable group not found")
    return group_to_out(updated)


@router.delete("/variable-groups/{group_id}")
async def delete_variable_group(
    group_id: uuid.UUID, store: SqlStore = Depends(get_sql_store)
):
    if not store.variable_groups.delete(group_id):
        raise HTTPException(status_code=404, detail="Variable group not found")
    return {"status": "deleted"}
