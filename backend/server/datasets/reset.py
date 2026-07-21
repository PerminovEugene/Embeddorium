"""Reset a Dataset's prepared corpus before it is prepared again.

Why this exists
---------------
Preparation is not additive. Re-running it re-fetches and re-parses the same
sources into **new** ``documents``/``crawl_targets`` rows, so without a reset the
previous run's artifacts are simply left behind — and worse, they actively break
the new run: ``validate_source`` dedups a seed against any already-active
crawl target for the same ``(dataset_id, normalized_url)``
(``CrawlTargetRepository.find_active_by_normalized_url``), and a target that
reached ``processed`` counts as active. A second prepare therefore has every
seed message swallowed, nothing is enqueued, no target ever finishes, and
``track_dataset_preparation`` — which only runs when a target finishes — never
fires, leaving the Dataset pinned in ``preparing`` for good.

So the reset is not housekeeping; it is what makes re-preparation work at all.

What gets removed
-----------------
Everything a preparation run persists, and everything downstream that was
derived from it, all scoped to the one Dataset:

* Qdrant points for the Dataset's chunks (deleted **first**, by explicit point
  id, while the chunk rows still exist to name them);
* ``documents`` and ``crawl_targets`` rows, in one transaction, cascading to
  ``document_chunks``, ``source_fetches``, ``discovered_links``,
  ``pipeline_documents`` and ``relevance_judgments``;
* the Dataset's on-disk artifact tree (raw + parsed files).

Pipeline runs themselves are left alone: a run records *how* an index was built
(its chunker, provider and collection), which stays meaningful — and inspectable
— after its chunks are gone. Deleting them would silently destroy the user's
configuration history, which re-preparing a corpus is not a licence to do.
"""

from __future__ import annotations

import logging
import uuid

from qdrant_client import QdrantClient

from backend.shared.models import CorpusPurgeCounts, Dataset
from backend.shared.pipeline.source_files import delete_dataset_files
from backend.shared.storage.sql.sql_store import SqlStore
from backend.shared import config
from backend.shared.storage.vector.collection_naming import build_collection_prefix
from backend.shared.storage.vector.vector_store import VectorStore

logger = logging.getLogger(__name__)


class DatasetResetError(Exception):
    """A reset the API refuses to perform, surfaced to the user.

    ``status`` maps to the HTTP code the router raises: 409 for "this would
    destroy something you have to confirm", 503 for a backing store that could
    not be reached.
    """

    def __init__(self, message: str, status: int = 409) -> None:
        super().__init__(message)
        self.message = message
        self.status = status


def collections_for_dataset(
    store: SqlStore, dataset: Dataset, qdrant: QdrantClient | None = None
) -> list[str]:
    """Every Qdrant collection this Dataset's vectors could live in.

    A Dataset has as many collections as it has been indexed with distinct
    models — the model is part of the name, precisely so two models never share
    one — and the name also embeds the Dataset's *mutable* name, so runs
    launched before a rename wrote elsewhere again. Each run therefore records
    the exact collection it used, and those names are authoritative.

    When a client is supplied, Qdrant is additionally scanned for any collection
    under this Dataset's ``<base>_<name>_`` prefix. That is what catches
    collections whose run row is gone, and collections created under the older
    model-agnostic naming scheme — neither is reconstructible from the current
    naming rules, and leaving them behind would strand vectors permanently once
    the chunk rows naming their points are purged.

    A listing failure propagates (``_delete_vectors`` turns it into a 503): if
    Qdrant cannot say which collections exist, this function cannot claim to
    have named all of them, and purging the chunk rows anyway is what makes the
    leftover vectors unreachable forever.
    """
    names: list[str] = []
    for run in store.pipeline_runs.list_by_dataset(dataset.id):
        collection = (run.actor_configs or {}).get("vector_store", {}).get("collection")
        if collection and collection not in names:
            names.append(collection)

    if qdrant is not None:
        prefix = build_collection_prefix(
            base=config.QDRANT_COLLECTION_BASE, dataset_name=dataset.name
        )
        for existing in qdrant.get_collections().collections:
            if existing.name.startswith(prefix) and existing.name not in names:
                names.append(existing.name)
    return names


def reset_dataset_corpus(
    *,
    store: SqlStore,
    dataset: Dataset,
    qdrant: QdrantClient | None = None,
    force: bool = False,
) -> CorpusPurgeCounts:
    """Drop every artifact of *dataset*'s previous preparation.

    Args:
        store: The SQL store owning the Dataset's rows.
        dataset: The Dataset being re-prepared (must have an ``id``).
        qdrant: Shared Qdrant client. ``None`` skips vector cleanup entirely —
            only for callers that provably have no vectors (tests); a server
            request always passes the process-wide client.
        force: Proceed even when the purge would cascade away relevance
            judgments.

    Raises:
        DatasetResetError: 409 when hand-made evaluation ground truth would be
            destroyed and *force* is not set; 503 when Qdrant could not be
            reached, in which case **no** rows are deleted.
    """
    dataset_id = dataset.id
    if dataset_id is None:
        raise DatasetResetError("Dataset has no id", status=400)

    _guard_evaluation_ground_truth(store, dataset_id, force=force)

    # Collect point ids before anything is deleted: the chunk rows are the only
    # record of which Qdrant points belong to this Dataset, so losing them first
    # would strand every vector permanently.
    chunk_ids = store.chunks.list_ids_by_dataset(dataset_id)
    deleted_points = _delete_vectors(store, dataset, chunk_ids, qdrant=qdrant)

    counts = store.datasets.purge_prepared_corpus(dataset_id)
    counts.vector_points = deleted_points

    # Files last: an orphaned file is harmless (nothing points at it any more)
    # whereas a row pointing at a deleted file is a read error.
    delete_dataset_files(str(dataset_id))

    logger.info(
        "dataset_corpus_reset dataset_id=%s documents=%d crawl_targets=%d vector_points=%d",
        dataset_id,
        counts.documents,
        counts.crawl_targets,
        counts.vector_points,
    )
    return counts


def _guard_evaluation_ground_truth(
    store: SqlStore, dataset_id: uuid.UUID, *, force: bool
) -> None:
    """Refuse the reset when it would cascade away relevance judgments.

    ``relevance_judgments.document_id`` cascades on document delete, so a reset
    silently destroys annotation work that can take hours to reproduce and that
    nothing else in the system can reconstruct. Every other artifact here is
    machine-derived and reproducible by re-running preparation; judgments are
    not, which is why they alone get a confirmation gate rather than the whole
    reset being opt-in.
    """
    if force:
        return

    judgments = store.evaluation.count_judgments_for_dataset(dataset_id)
    if judgments:
        raise DatasetResetError(
            f"Re-preparing this dataset deletes its {judgments} relevance "
            "judgment(s), because ground truth points at canonical documents "
            "that preparation replaces. Re-send with force=true to proceed.",
            status=409,
        )


def _delete_vectors(
    store: SqlStore,
    dataset: Dataset,
    chunk_ids: list[uuid.UUID],
    *,
    qdrant: QdrantClient | None,
) -> int:
    """Delete the Dataset's points from every collection it may have used.

    Runs before the SQL purge so a Qdrant outage aborts the reset with the
    relational rows still intact — leaving vectors whose chunk rows are gone
    would make them undeletable, since the ids naming them would be lost.
    """
    if qdrant is None or not chunk_ids:
        return 0

    point_ids = [str(chunk_id) for chunk_id in chunk_ids]
    deleted = 0
    try:
        for collection in collections_for_dataset(store, dataset, qdrant):
            deleted += VectorStore(collection=collection, client=qdrant).delete_points(
                point_ids
            )
    except Exception as exc:
        logger.exception(
            "dataset_vector_reset_failed dataset_id=%s points=%d",
            dataset.id,
            len(point_ids),
        )
        raise DatasetResetError(
            "Could not delete this dataset's vectors from Qdrant; nothing was "
            "changed. Retry once the vector store is reachable.",
            status=503,
        ) from exc
    return deleted
