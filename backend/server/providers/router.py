"""CRUD endpoints for ``Provider`` rows (``/providers``).

A provider supplies a model (Ollama, a remote OpenAI-compatible endpoint, or
a mock for testing). Request/response bodies use camelCase to match the UI's
``Provider`` union (``ui/src/components/providers/types.ts``); see
``providers/schemas.py`` for the camelCase<->domain mapping.
"""

from __future__ import annotations

import asyncio
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query

from backend.plugins.provider_types.base import ModelDiscoveryError
from backend.plugins.provider_types.registry import (
    discover_models,
    list_provider_type_configs,
)
from backend.server.common import Page, PageParams, page_params
from backend.server.dependencies import get_sql_store
from backend.server.providers.config_schemas import (
    ProviderTypeConfigOut,
    provider_type_config_to_out,
)
from backend.server.providers.schemas import (
    DiscoveredModelOut,
    DiscoverModelsIn,
    ProviderIn,
    ProviderOut,
    discovered_model_to_out,
    provider_in_to_domain,
    provider_to_out,
)
from backend.shared.models import Provider
from backend.shared.storage.sql.sql_store import SqlStore

router = APIRouter(prefix="/providers", tags=["providers"])


def _parse_id(provider_id: str) -> uuid.UUID:
    try:
        return uuid.UUID(provider_id)
    except (ValueError, TypeError):
        raise HTTPException(status_code=404, detail="Provider not found")


_provider_page = page_params(
    sortable=("name", "providerType", "modelType", "createdAt"),
    default_sort="createdAt",
)


@router.get("", response_model=Page[ProviderOut], response_model_by_alias=True)
async def list_providers(
    model_type: str | None = Query(
        None, alias="modelType", description="Show only providers serving this model type."
    ),
    runtime: Literal["builtin", "remote"] | None = Query(
        None, description="Show only in-process (builtin) or networked (remote) providers."
    ),
    params: PageParams = Depends(_provider_page),
    store: SqlStore = Depends(get_sql_store),
) -> Page[ProviderOut]:
    """One page of providers, newest first by default.

    The registry's facets are applied here rather than in the browser so that
    the page and its total describe the filtered set.
    """
    providers, total = store.providers.page(
        limit=params.limit,
        offset=params.offset,
        q=params.q,
        sort=params.sort,
        descending=params.descending,
        model_type=model_type,
        # "Runtime" is a property of the provider *plugin*, not of the row, so
        # it is resolved through the registry into the provider-type names that
        # run that way and matched as a set.
        provider_types=_provider_types_with_runtime(runtime),
    )
    return Page.of([provider_to_out(p) for p in providers], total, params)


def _provider_types_with_runtime(runtime: str | None) -> list[str] | None:
    """Provider-type names whose adapter runs in-process / over the network."""
    if runtime is None:
        return None
    return [config.name for config in list_provider_type_configs() if config.type == runtime]


@router.get(
    "/configs",
    response_model=list[ProviderTypeConfigOut],
    response_model_by_alias=True,
)
async def list_provider_configs() -> list[ProviderTypeConfigOut]:
    """List every auto-discovered provider adapter and its form metadata."""
    return [
        provider_type_config_to_out(config) for config in list_provider_type_configs()
    ]


@router.post(
    "/discover-models",
    response_model=list[DiscoveredModelOut],
    response_model_by_alias=True,
)
async def discover_provider_models(
    payload: DiscoverModelsIn,
) -> list[DiscoveredModelOut]:
    """Scan a provider's server for the models it is currently serving.

    Takes the connection config being edited rather than a provider id, so the
    form can offer a scan before the provider exists. POST (not GET) because that
    config may carry an API key, which has no business in a URL or an access log.

    Only provider types whose config advertises ``supportsModelDiscovery`` accept
    this (400 otherwise). A provider that is simply unreachable is an upstream
    failure, not a bad request, so it answers 502.
    """
    try:
        # Discovery is blocking HTTP against a third-party server; keep it off
        # the event loop, as the rerank and embed paths do.
        models = await asyncio.to_thread(
            discover_models, payload.provider_type, payload.config
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ModelDiscoveryError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return [discovered_model_to_out(model) for model in models]


def _provider_from_payload(payload: ProviderIn) -> Provider:
    try:
        return provider_in_to_domain(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("", response_model=ProviderOut, response_model_by_alias=True)
async def create_provider(
    payload: ProviderIn, store: SqlStore = Depends(get_sql_store)
) -> ProviderOut:
    """Create a provider and return it with its generated id."""
    created = store.providers.create(_provider_from_payload(payload))
    return provider_to_out(created)


@router.get("/{provider_id}", response_model=ProviderOut, response_model_by_alias=True)
async def get_provider(
    provider_id: str, store: SqlStore = Depends(get_sql_store)
) -> ProviderOut:
    """Fetch a single provider by id, or 404 if it doesn't exist."""
    parsed = _parse_id(provider_id)
    provider = store.providers.get(parsed)
    if provider is None:
        raise HTTPException(status_code=404, detail="Provider not found")
    return provider_to_out(provider)


@router.put("/{provider_id}", response_model=ProviderOut, response_model_by_alias=True)
async def update_provider(
    provider_id: str, payload: ProviderIn, store: SqlStore = Depends(get_sql_store)
) -> ProviderOut:
    """Replace a provider's fields, or 404 if it doesn't exist."""
    parsed = _parse_id(provider_id)
    updated = store.providers.update(parsed, _provider_from_payload(payload))
    if updated is None:
        raise HTTPException(status_code=404, detail="Provider not found")
    return provider_to_out(updated)


@router.delete("/{provider_id}")
async def delete_provider(
    provider_id: str, store: SqlStore = Depends(get_sql_store)
) -> dict:
    """Delete a provider, or 404 if it doesn't exist."""
    parsed = _parse_id(provider_id)
    deleted = store.providers.delete(parsed)
    if not deleted:
        raise HTTPException(status_code=404, detail="Provider not found")
    return {"status": "deleted"}
