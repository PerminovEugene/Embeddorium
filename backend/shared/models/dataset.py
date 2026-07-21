from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum
from typing import Annotated, Literal, Optional, Union

from pydantic import BaseModel, Field


class DatasetPreparationStatus(StrEnum):
    """Lifecycle of a Dataset's source-preparation stage.

    A Dataset is the reusable corpus boundary: it owns sources, fetching,
    parsing and the canonical parsed documents. This status tracks *only* that
    preparation work; chunking/embedding/indexing is a separate pipeline
    concern and never advances this field.

    States
    ------
    NOT_PREPARED
        No preparation has run, or the source/parser/crawl/filter config was
        changed after a previous preparation (which makes the corpus stale and
        resets the Dataset to this state). Pipelines must not index from here.
    PREPARING
        A preparation run is in flight (sources are being fetched/parsed).
    PREPARED
        Every seeded source reached a terminal parsed/skip state with no
        failures. The canonical documents are ready for pipelines to index.
    PREPARED_WITH_ERRORS
        Preparation finished but at least one source failed permanently. The
        successfully parsed documents are still usable; the Dataset is indexable
        but the failures are surfaced for inspection.
    FAILED
        Preparation could not proceed at all (e.g. no source produced a
        document).
    """

    NOT_PREPARED = "not_prepared"
    PREPARING = "preparing"
    PREPARED = "prepared"
    PREPARED_WITH_ERRORS = "prepared_with_errors"
    FAILED = "failed"


# Preparation statuses from which a pipeline may safely build an index. A
# Dataset that is not in one of these is either unprepared, mid-preparation, or
# failed, and must be (re)prepared before new pipelines use it.
INDEXABLE_PREPARATION_STATUSES = frozenset(
    {
        DatasetPreparationStatus.PREPARED,
        DatasetPreparationStatus.PREPARED_WITH_ERRORS,
    }
)


class CorpusPurgeCounts(BaseModel):
    """How many rows a corpus purge removed, per table it touched directly.

    Only the two tables the purge deletes from are counted; everything else
    (chunks, source fetches, discovered links, pipeline documents, relevance
    judgments) goes away through ``ON DELETE CASCADE`` and is deliberately not
    re-queried, since counting it would mean an extra pass over rows that no
    longer exist. ``vector_points`` is the number of Qdrant point ids submitted
    for deletion before the rows were dropped.
    """

    documents: int = 0
    crawl_targets: int = 0
    vector_points: int = 0


class WebDataset(BaseModel):
    """A dataset sourced from a single URL.

    Crawl scope (whether to follow child links, cross-domain, and how deep)
    is configured on the Dataset's preparation config (``prep_config``) — the
    single source of truth the preparation crawl reads — not on any pipeline.
    """

    id: Optional[uuid.UUID] = None
    name: str

    source_type: Literal["web"] = "web"

    url: str

    # Source-preparation lifecycle. Owned entirely by the Dataset's preparation
    # stage; pipelines read it (to gate indexing) but never write it.
    preparation_status: DatasetPreparationStatus = DatasetPreparationStatus.NOT_PREPARED
    prepared_at: Optional[datetime] = None

    # Corpus identity: bumped on every preparation start, fingerprint recomputed
    # on completion. Evaluation Sets pin these to detect that the canonical text
    # they were annotated against has changed.
    preparation_generation: int = 0
    corpus_fingerprint: Optional[str] = None

    created_at: Optional[datetime] = None


class LocalDataset(BaseModel):
    """A dataset sourced from local filesystem files/folders."""

    id: Optional[uuid.UUID] = None
    name: str

    source_type: Literal["local"] = "local"

    # Selected file/folder paths.
    paths: list[str]

    preparation_status: DatasetPreparationStatus = DatasetPreparationStatus.NOT_PREPARED
    prepared_at: Optional[datetime] = None

    preparation_generation: int = 0
    corpus_fingerprint: Optional[str] = None

    created_at: Optional[datetime] = None


Dataset = Annotated[Union[WebDataset, LocalDataset], Field(discriminator="source_type")]
