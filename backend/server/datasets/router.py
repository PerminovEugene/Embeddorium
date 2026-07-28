"""CRUD endpoints for ``Dataset`` rows (``/datasets``).

A dataset describes where ingestion content comes from (web crawl vs. local
files). Request/response bodies use camelCase to match the UI's
``Dataset`` union (``ui/src/components/datasets/types.ts``); see
``datasets/schemas.py`` for the camelCase<->domain mapping.
"""

from __future__ import annotations

import logging
import uuid

from dramatiq.brokers.rabbitmq import RabbitmqBroker
from fastapi import APIRouter, Depends, HTTPException, Query
from qdrant_client import QdrantClient

from backend.server.datasets.prepare import seed_dataset_preparation
from backend.server.datasets.reset import DatasetResetError, reset_dataset_corpus
from backend.server.common import Page, PageParams, page_params
from backend.server.datasets.schemas import (
    DatasetIn,
    DatasetOut,
    DatasetTargetOut,
    crawl_target_to_out,
    dataset_in_to_domain,
    dataset_to_out,
)
from backend.server.dependencies import (
    get_broker,
    get_qdrant_client,
    get_sql_store,
)
from backend.shared.models import (
    DatasetPreparationConfig,
    DatasetPreparationStatus,
)
from backend.shared.pipeline.source_files import (
    delete_dataset_files,
)
from backend.shared.storage.sql.sql_store import SqlStore

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/datasets", tags=["datasets"])


def _parse_id(dataset_id: str) -> uuid.UUID:
    try:
        return uuid.UUID(dataset_id)
    except (ValueError, TypeError):
        raise HTTPException(status_code=404, detail="Dataset not found")


_dataset_page = page_params(
    sortable=("name", "sourceType", "preparationStatus", "preparedAt", "createdAt"),
    default_sort="createdAt",
)


@router.get("", response_model=Page[DatasetOut], response_model_by_alias=True)
async def list_datasets(
    params: PageParams = Depends(_dataset_page),
    store: SqlStore = Depends(get_sql_store),
) -> Page[DatasetOut]:
    """One page of datasets, newest first by default."""
    datasets, total = store.datasets.page(
        limit=params.limit,
        offset=params.offset,
        q=params.q,
        sort=params.sort,
        descending=params.descending,
    )
    return Page.of([dataset_to_out(d) for d in datasets], total, params)


@router.post("", response_model=DatasetOut, response_model_by_alias=True)
async def create_dataset(
    payload: DatasetIn, store: SqlStore = Depends(get_sql_store)
) -> DatasetOut:
    """Create a dataset and return it with its generated id."""
    created = store.datasets.create(dataset_in_to_domain(payload))
    return dataset_to_out(created)


@router.get("/{dataset_id}", response_model=DatasetOut, response_model_by_alias=True)
async def get_dataset(
    dataset_id: str, store: SqlStore = Depends(get_sql_store)
) -> DatasetOut:
    """Fetch a single dataset by id, or 404 if it doesn't exist."""
    parsed = _parse_id(dataset_id)
    dataset = store.datasets.get(parsed)
    if dataset is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return dataset_to_out(dataset)


@router.put("/{dataset_id}", response_model=DatasetOut, response_model_by_alias=True)
async def update_dataset(
    dataset_id: str, payload: DatasetIn, store: SqlStore = Depends(get_sql_store)
) -> DatasetOut:
    """Replace a dataset's fields, or 404 if it doesn't exist."""
    parsed = _parse_id(dataset_id)
    updated = store.datasets.update(parsed, dataset_in_to_domain(payload))
    if updated is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return dataset_to_out(updated)


@router.delete("/{dataset_id}")
async def delete_dataset(
    dataset_id: str, store: SqlStore = Depends(get_sql_store)
) -> dict:
    """Delete a dataset, or 404 if it doesn't exist.

    Also removes the Dataset's on-disk artifact tree (raw + canonical parsed
    documents); pipeline-run logs are untouched.
    """
    parsed = _parse_id(dataset_id)
    deleted = store.datasets.delete(parsed)
    if not deleted:
        raise HTTPException(status_code=404, detail="Dataset not found")
    delete_dataset_files(str(parsed))
    return {"status": "deleted"}


@router.get("/{dataset_id}/prep-config")
async def get_dataset_prep_config(
    dataset_id: str, store: SqlStore = Depends(get_sql_store)
) -> dict:
    """The Dataset's source-preparation config (validate/fetch/parse/filter/links).

    Returned fully resolved: every block absent from storage is filled with its
    model defaults, so the UI always renders a complete form.
    """
    parsed = _parse_id(dataset_id)
    raw = store.datasets.get_prep_config(parsed)
    if raw is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return DatasetPreparationConfig.model_validate(raw).model_dump()


@router.put(
    "/{dataset_id}/prep-config", response_model=DatasetOut, response_model_by_alias=True
)
async def update_dataset_prep_config(
    dataset_id: str,
    payload: dict,
    store: SqlStore = Depends(get_sql_store),
) -> DatasetOut:
    """Replace the Dataset's preparation config; invalidates the prepared corpus.

    Changing how sources are fetched, filtered, parsed or crawled makes the
    existing canonical documents stale, so the Dataset drops back to
    ``not_prepared`` and must be prepared again before new pipelines index it.
    Existing pipelines keep their provenance — they are not silently repointed
    at content that has not been produced yet.

    Returns 409 while a preparation run is in flight, since changing the config
    underneath it would yield a corpus that matches neither setting.
    """
    parsed = _parse_id(dataset_id)
    dataset = store.datasets.get(parsed)
    if dataset is None:
        raise HTTPException(status_code=404, detail="Dataset not found")

    if dataset.preparation_status == DatasetPreparationStatus.PREPARING:
        raise HTTPException(
            status_code=409,
            detail=(
                "Dataset preparation is running; wait for it to finish before changing the preparation config."
            ),
        )

    # Validate into the typed config so unknown/malformed keys can't be stored.
    config = DatasetPreparationConfig.model_validate(payload or {})
    updated = store.datasets.set_prep_config(parsed, config.model_dump())
    if updated is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return dataset_to_out(updated)


@router.post(
    "/{dataset_id}/prepare", response_model=DatasetOut, response_model_by_alias=True
)
async def prepare_dataset(
    dataset_id: str,
    force: bool = Query(
        False,
        description=(
            "Proceed even when resetting the corpus deletes relevance judgments."
        ),
    ),
    store: SqlStore = Depends(get_sql_store),
    broker: RabbitmqBroker = Depends(get_broker),
    qdrant: QdrantClient = Depends(get_qdrant_client),
) -> DatasetOut:
    """Start Dataset preparation: fetch and parse the configured sources.

    Preparation produces the canonical parsed documents that pipelines later
    index. It creates no chunks, embeddings or vector collections, and is
    independent of any pipeline.

    Preparation always starts from a clean corpus: any artifacts left by a
    previous preparation are removed first (see ``datasets/reset.py``). This is
    unconditional rather than a flag, because preparation re-derives the whole
    corpus from its sources — and because leaving the old crawl targets in place
    makes the new run a silent no-op, since ``validate_source`` dedups every
    seed against them.

    Returns 409 if preparation is already in flight, or if the reset would
    cascade away relevance judgments and ``force`` is not set.
    """
    parsed = _parse_id(dataset_id)
    dataset = store.datasets.get(parsed)
    if dataset is None:
        raise HTTPException(status_code=404, detail="Dataset not found")

    if dataset.preparation_status == DatasetPreparationStatus.PREPARING:
        raise HTTPException(
            status_code=409, detail="Dataset preparation is already running"
        )

    # Clear the previous preparation's artifacts *before* the status flip, so a
    # refusal here (e.g. ground truth would be lost) leaves the Dataset exactly
    # as it was rather than stuck mid-transition.
    try:
        reset_dataset_corpus(store=store, dataset=dataset, qdrant=qdrant, force=force)
    except DatasetResetError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc

    # Flip to PREPARING *before* seeding so the tracker (poked as soon as the
    # first source finishes) sees a dataset that is legitimately in flight.
    updated = store.datasets.set_preparation_status(
        parsed, DatasetPreparationStatus.PREPARING
    )

    try:
        seed_dataset_preparation(dataset_id=parsed, dataset=dataset, broker=broker)
    except ValueError as exc:
        # Unsupported source_type — roll the status back so the Dataset is not
        # left stuck in PREPARING with nothing queued.
        store.datasets.set_preparation_status(parsed, DatasetPreparationStatus.FAILED)
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        # Anything else (most often the broker being down or refusing auth)
        # happens after the flip to PREPARING. Without this rollback the
        # Dataset stays PREPARING forever and every retry 409s, so a transient
        # broker outage turns into a permanently wedged Dataset.
        logger.exception("dataset_preparation_seed_failed dataset_id=%s", parsed)
        store.datasets.set_preparation_status(parsed, DatasetPreparationStatus.FAILED)
        raise HTTPException(
            status_code=503, detail="Could not queue dataset preparation"
        ) from exc

    return dataset_to_out(updated or dataset)


_target_page = page_params(
    sortable=("url", "status", "outcome", "detail", "depth", "createdAt", "processedAt"),
    default_sort="createdAt",
    default_dir="asc",
)


@router.get(
    "/{dataset_id}/targets",
    response_model=Page[DatasetTargetOut],
    response_model_by_alias=True,
)
async def list_dataset_targets(
    dataset_id: str,
    params: PageParams = Depends(_target_page),
    store: SqlStore = Depends(get_sql_store),
) -> Page[DatasetTargetOut]:
    """Paginated per-source progress for a Dataset's preparation.

    This is the preparation counterpart to ``/pipeline-runs/{id}/targets``:
    crawl targets are scoped by ``dataset_id`` now that fetching and parsing
    belong to the Dataset, so per-source status lives here rather than on a run.
    """
    parsed = _parse_id(dataset_id)
    if store.datasets.get(parsed) is None:
        raise HTTPException(status_code=404, detail="Dataset not found")

    targets, total = store.crawl_targets.page_by_dataset(
        parsed,
        limit=params.limit,
        offset=params.offset,
        q=params.q,
        sort=params.sort,
        descending=params.descending,
    )
    return Page.of([crawl_target_to_out(t) for t in targets], total, params)
