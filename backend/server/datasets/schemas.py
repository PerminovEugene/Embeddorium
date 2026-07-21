"""camelCase API schemas for the ``/datasets`` endpoints.

Mirrors the UI's discriminated ``Dataset`` union (``ui/src/components/
datasets/types.ts``) field-for-field, so request/response bodies need no
reshaping on the frontend. These are pure API-layer models: route handlers
translate to/from the snake_case domain models in ``backend.shared.models``.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, List, Literal, Optional, Union

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from backend.shared.models import (
    CrawlTarget,
    Dataset,
    DatasetPreparationStatus,
    LocalDataset,
    WebDataset,
)


class _CamelModel(BaseModel):
    """Base for API schemas: camelCase on the wire, snake_case in Python."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class WebDatasetIn(_CamelModel):
    """Request body for creating/updating a web dataset."""

    name: str
    source_type: Literal["web"] = "web"
    url: str


class LocalDatasetIn(_CamelModel):
    """Request body for creating/updating a local dataset."""

    name: str
    source_type: Literal["local"] = "local"
    paths: List[str]


DatasetIn = Annotated[
    Union[WebDatasetIn, LocalDatasetIn], Field(discriminator="source_type")
]


class _PreparedDatasetOut(_CamelModel):
    """Fields every dataset response carries about its preparation stage.

    Preparation is Dataset-owned: it turns configured sources into the canonical
    parsed documents a pipeline later indexes. The UI needs this on the plain
    ``/datasets`` listing (not just ``/datasets/{id}/corpus``) so it can show
    per-dataset state and gate the "Prepare" action without an extra request
    per row.
    """

    id: uuid.UUID
    name: str
    preparation_status: DatasetPreparationStatus = DatasetPreparationStatus.NOT_PREPARED
    prepared_at: Optional[datetime] = None
    # Corpus identity — bumped on each preparation, pinned by Evaluation Sets.
    preparation_generation: int = 0
    corpus_fingerprint: Optional[str] = None
    created_at: Optional[datetime] = None


class WebDatasetOut(_PreparedDatasetOut):
    """Response body for a web dataset."""

    source_type: Literal["web"] = "web"
    url: str


class LocalDatasetOut(_PreparedDatasetOut):
    """Response body for a local dataset."""

    source_type: Literal["local"] = "local"
    paths: List[str]


DatasetOut = Union[WebDatasetOut, LocalDatasetOut]


def dataset_in_to_domain(payload: DatasetIn) -> Dataset:
    """Map a validated camelCase request body to its snake_case domain model."""
    if payload.source_type == "web":
        return WebDataset(name=payload.name, url=payload.url)
    return LocalDataset(name=payload.name, paths=payload.paths)


class DatasetTargetOut(_CamelModel):
    """One source's progress through preparation.

    Mirrors ``PipelineRunTargetOut`` minus ``chunkCount``: chunks come from
    pipeline indexing, so a preparation target has none to report.
    """

    id: uuid.UUID
    # original_url is exposed as the shorter "url" key; normalizedUrl carries
    # the canonical form.
    url: str
    normalized_url: str
    status: str
    depth: int = 0
    skip_reason: Optional[str] = None
    error: Optional[str] = None
    document_id: Optional[uuid.UUID] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
    processed_at: Optional[datetime] = None


class DatasetTargetsPage(_CamelModel):
    """Paginated per-source preparation progress for one Dataset."""

    items: List[DatasetTargetOut]
    total: int
    limit: int
    offset: int


def crawl_target_to_out(target: CrawlTarget) -> DatasetTargetOut:
    """Map a domain ``CrawlTarget`` to its camelCase preparation response."""
    return DatasetTargetOut(
        id=target.id,
        url=target.original_url,
        normalized_url=target.normalized_url,
        status=str(target.status),
        depth=target.depth,
        skip_reason=target.skip_reason,
        error=target.error,
        document_id=target.document_id,
        created_at=target.created_at,
        updated_at=target.updated_at,
        processed_at=target.processed_at,
    )


def _preparation_fields(dataset: Dataset) -> dict:
    """The preparation block shared by both dataset response shapes."""
    return {
        "preparation_status": dataset.preparation_status,
        "prepared_at": dataset.prepared_at,
        "preparation_generation": dataset.preparation_generation,
        "corpus_fingerprint": dataset.corpus_fingerprint,
    }


def dataset_to_out(dataset: Dataset) -> DatasetOut:
    """Map a snake_case domain model to its camelCase response schema."""
    if isinstance(dataset, WebDataset):
        return WebDatasetOut(
            id=dataset.id,
            name=dataset.name,
            url=dataset.url,
            created_at=dataset.created_at,
            **_preparation_fields(dataset),
        )
    return LocalDatasetOut(
        id=dataset.id,
        name=dataset.name,
        paths=dataset.paths,
        created_at=dataset.created_at,
        **_preparation_fields(dataset),
    )
