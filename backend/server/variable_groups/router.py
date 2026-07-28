"""Route handlers for the ``/variable-groups`` endpoints.

A variable group is a reusable, named set of positional template values
(``{{0}}``, ``{{1}}``, …) that Search/Compare queries can be filled with, so a
user can save a substitution set once ("book reviews" → good, bad) and reuse it
across searches.
"""

import uuid

from fastapi import APIRouter, Depends, HTTPException

from backend.server.common import Page, PageParams, page_params
from backend.server.dependencies import get_sql_store
from backend.server.variable_groups.schemas import (
    VariableGroupIn,
    VariableGroupOut,
    group_to_out,
)
from backend.shared.models import VariableGroup
from backend.shared.storage.sql.sql_store import SqlStore

router = APIRouter(tags=["variable-groups"])


_group_page = page_params(
    sortable=("name", "createdAt", "updatedAt"),
    default_sort="createdAt",
)


@router.get(
    "/variable-groups",
    response_model=Page[VariableGroupOut],
    response_model_by_alias=True,
)
async def list_variable_groups(
    params: PageParams = Depends(_group_page),
    store: SqlStore = Depends(get_sql_store),
) -> Page[VariableGroupOut]:
    """One page of saved variable groups, newest first by default."""
    groups, total = store.variable_groups.page(
        limit=params.limit,
        offset=params.offset,
        q=params.q,
        sort=params.sort,
        descending=params.descending,
    )
    return Page.of([group_to_out(g) for g in groups], total, params)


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
