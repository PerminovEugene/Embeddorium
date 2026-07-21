"""track_dataset_preparation completes a Dataset's corpus.

Completion is derived purely from the Dataset's own crawl frontier. There is no
embed condition anywhere in this actor: a Dataset finishes preparing without a
single chunk, embedding or vector collection existing — which is what makes a
prepared corpus reusable by any number of pipelines.
"""

import uuid
from unittest.mock import MagicMock

from backend.actors.track_dataset_preparation_actor import track_dataset_preparation
from backend.shared.models import DatasetPreparationStatus, WebDataset


def _make_dataset(
    dataset_id: uuid.UUID,
    status: DatasetPreparationStatus = DatasetPreparationStatus.PREPARING,
) -> WebDataset:
    return WebDataset(
        id=dataset_id,
        name="estonian-laws",
        source_type="web",
        url="https://example.com",
        preparation_status=status,
    )


def _make_store(
    *,
    dataset,
    active: int = 0,
    failed: int = 0,
) -> MagicMock:
    store = MagicMock()
    store.datasets.get.return_value = dataset
    store.crawl_targets.count_active_for_dataset.return_value = active
    store.crawl_targets.count_failed_for_dataset.return_value = failed
    return store


def test_missing_dataset_is_skipped() -> None:
    store = _make_store(dataset=None)

    track_dataset_preparation(dataset_id=str(uuid.uuid4()), store=store)

    store.datasets.set_preparation_status.assert_not_called()


def test_dataset_not_preparing_is_skipped() -> None:
    dataset_id = uuid.uuid4()
    store = _make_store(
        dataset=_make_dataset(dataset_id, DatasetPreparationStatus.PREPARED)
    )

    track_dataset_preparation(dataset_id=str(dataset_id), store=store)

    store.datasets.set_preparation_status.assert_not_called()


def test_active_sources_block_completion() -> None:
    dataset_id = uuid.uuid4()
    store = _make_store(dataset=_make_dataset(dataset_id), active=2)

    track_dataset_preparation(dataset_id=str(dataset_id), store=store)

    store.datasets.set_preparation_status.assert_not_called()


def test_drained_frontier_marks_dataset_prepared() -> None:
    dataset_id = uuid.uuid4()
    store = _make_store(dataset=_make_dataset(dataset_id), active=0, failed=0)

    track_dataset_preparation(dataset_id=str(dataset_id), store=store)

    args, kwargs = store.datasets.set_preparation_status.call_args
    assert args[1] == DatasetPreparationStatus.PREPARED
    assert kwargs["stamp_prepared_at"] is True

    # Completion consulted only preparation state — never chunks or embeddings.
    store.chunks.assert_not_called()


def test_permanent_failures_mark_prepared_with_errors() -> None:
    """Partial failures still leave a usable, indexable corpus."""
    dataset_id = uuid.uuid4()
    store = _make_store(dataset=_make_dataset(dataset_id), active=0, failed=1)

    track_dataset_preparation(dataset_id=str(dataset_id), store=store)

    args, _ = store.datasets.set_preparation_status.call_args
    assert args[1] == DatasetPreparationStatus.PREPARED_WITH_ERRORS


def test_invalid_dataset_id_is_skipped() -> None:
    store = _make_store(dataset=None)

    track_dataset_preparation(dataset_id="not-a-uuid", store=store)

    store.datasets.get.assert_not_called()
    store.datasets.set_preparation_status.assert_not_called()
