from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum
from typing import Optional

from pydantic import BaseModel


class CrawlTargetStatus(StrEnum):
    DISCOVERED = "discovered"
    QUEUED = "queued"

    # Pipeline stages (each owned by one actor via a compare-and-set lock).
    FETCHING = "fetching"
    FETCHED = "fetched"
    PARSING = "parsing"
    PARSED = "parsed"
    CHUNKING = "chunking"
    CHUNKED = "chunked"
    SCHEDULING = "scheduling"
    # A target whose document has at least one chunk still not embedded, once
    # schedule_discovered_links has finished scheduling its outgoing links.
    # Only embed_chunks moves a target out of this status (to PROCESSED), by
    # finalizing once the document's last chunk is embedded. Targets whose
    # document has zero chunks skip this status entirely and go straight from
    # SCHEDULING to PROCESSED, since no embed_chunks batch will ever run for
    # them. See embed_chunks_actor and schedule_discovered_links_actor.
    EMBEDDING = "embedding"
    PROCESSED = "processed"

    # Local-file (XML) ingestion chain: relevance gate between fetch and parse.
    # Web targets never enter these statuses.
    FILTERING = "filtering"
    FILTERED = "filtered"

    # Terminal / skip states.
    SKIPPED = "skipped"
    SKIPPED_UNSUPPORTED = "skipped_unsupported"
    FAILED_TRANSIENT = "failed_transient"
    FAILED_PERMANENT = "failed_permanent"

    # Legacy statuses kept for backwards compatibility with existing rows.
    PROCESSING = "processing"
    FAILED = "failed"


# Statuses from which a URL should NOT be re-queued by the frontier manager.
# Transient failures (and the legacy FAILED) stay re-queueable.
TERMINAL_OR_ACTIVE_STATUSES = frozenset(
    s
    for s in CrawlTargetStatus
    if s not in (CrawlTargetStatus.FAILED_TRANSIENT, CrawlTargetStatus.FAILED)
)

# Reason recorded on a target the relevance filter rejected. It is the one skip
# that is a normal, expected result rather than a problem, which is why the
# preparation outcome below separates it from the other skips.
SKIP_REASON_NOT_RELEVANT = "not_relevant"


class PreparationOutcome(StrEnum):
    """What preparing one source actually produced.

    A coarser view than :class:`CrawlTargetStatus`: statuses track a target's
    position in the fetch/parse chain, whereas an outcome answers the question
    the reader is asking — did this source make it into the corpus, and if not,
    was that by design? The preparation UI filters on this, so it is derived in
    exactly one place (:func:`preparation_outcome`) and pushed down to SQL by
    ``CrawlTargetRepository``.
    """

    PREPARED = "prepared"
    FILTERED_OUT = "filtered_out"
    SKIPPED = "skipped"
    FAILED = "failed"
    IN_PROGRESS = "in_progress"


def preparation_outcome(status: str, skip_reason: str | None, *, has_document: bool) -> PreparationOutcome:
    """Classify one source's preparation result.

    Producing a canonical document is what "prepared" means, so it outranks the
    status: a target can be left in a non-terminal status by a crash after its
    document was written, and reporting that as in-progress forever would be
    wrong.
    """
    if has_document:
        return PreparationOutcome.PREPARED
    if status == CrawlTargetStatus.SKIPPED and skip_reason == SKIP_REASON_NOT_RELEVANT:
        return PreparationOutcome.FILTERED_OUT
    if status.startswith("skipped"):
        return PreparationOutcome.SKIPPED
    if status.startswith("failed"):
        return PreparationOutcome.FAILED
    return PreparationOutcome.IN_PROGRESS


class CrawlTarget(BaseModel):
    id: Optional[uuid.UUID] = None

    original_url: str
    normalized_url: str

    # The Dataset this crawl frontier entry belongs to. Sources and their
    # fetch/parse progress are owned by the Dataset (the reusable corpus),
    # scoping dedup and the preparation crawl to a single Dataset. NULL only for
    # rows written before the dataset/pipeline split (backfilled by migration
    # 032 from the legacy pipeline run's dataset snapshot).
    dataset_id: Optional[uuid.UUID] = None

    # Legacy: pre-split, crawl targets were scoped to a pipeline run. Kept
    # nullable for backward compatibility with existing rows / Qdrant payloads;
    # the preparation flow no longer reads or writes it.
    pipeline_id: Optional[uuid.UUID] = None

    status: CrawlTargetStatus = CrawlTargetStatus.DISCOVERED

    # Root sources are depth 0; every discovered child increments its parent's
    # depth. schedule_discovered_links stops expanding at the configured limit.
    depth: int = 0

    document_id: Optional[uuid.UUID] = None

    parent_chunk_id: Optional[uuid.UUID] = None
    parent_document_id: Optional[uuid.UUID] = None

    # Relative path of this target's per-URL log folder, nested under its
    # parent's (e.g. "emta_ee-a1b2/some-subpage-c3d4"). See log_routing.py.
    log_dir: Optional[str] = None

    error: Optional[str] = None
    skip_reason: Optional[str] = None

    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    # Set when the target reaches PROCESSED (see UnitOfWork.set_status and
    # UnitOfWork.finalize_target_if_all_chunks_embedded). (processed_at -
    # created_at) gives this target's single-file/URL processing time. None
    # for targets that have not yet reached PROCESSED, and for rows written
    # before migration 023.
    processed_at: Optional[datetime] = None
