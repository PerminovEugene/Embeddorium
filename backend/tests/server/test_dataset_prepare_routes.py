"""Dataset preparation endpoints: prepare, prep-config, and corpus invalidation.

Preparation is Dataset-owned and independent of any pipeline: it produces the
canonical documents, never chunks or embeddings.
"""

from __future__ import annotations

import os
import uuid
from contextlib import contextmanager
from unittest.mock import MagicMock, patch

os.environ.setdefault("POSTGRES_USER", "test")
os.environ.setdefault("POSTGRES_PASSWORD", "test")
os.environ.setdefault("POSTGRES_DB", "test")
os.environ.setdefault("RABBITMQ_USER", "test")
os.environ.setdefault("RABBITMQ_PASSWORD", "test")

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from backend.server.datasets.router import router  # noqa: E402
from backend.server.dependencies import (  # noqa: E402
    get_broker,
    get_qdrant_client,
    get_sql_store,
)
from backend.shared.models import (  # noqa: E402
    CorpusPurgeCounts,
    DatasetPreparationStatus,
    WebDataset,
)

_app = FastAPI()
_app.include_router(router)
client = TestClient(_app)

_DATASET_ID = uuid.uuid4()


def _make_dataset(
    status: DatasetPreparationStatus = DatasetPreparationStatus.NOT_PREPARED,
) -> WebDataset:
    return WebDataset(
        id=_DATASET_ID,
        name="estonian-laws",
        source_type="web",
        url="https://example.com",
        preparation_status=status,
    )


def _make_store(
    dataset,
    *,
    prep_config: dict | None = None,
    judgments: int = 0,
    chunk_ids: list[uuid.UUID] | None = None,
) -> MagicMock:
    store = MagicMock()
    store.datasets.get.return_value = dataset
    store.datasets.get_prep_config.return_value = (
        prep_config if prep_config is not None else {}
    )
    store.datasets.set_preparation_status.return_value = dataset
    store.datasets.set_prep_config.return_value = dataset
    # Corpus-reset collaborators, exercised on every prepare call.
    store.datasets.purge_prepared_corpus.return_value = CorpusPurgeCounts(
        documents=2, crawl_targets=2
    )
    store.evaluation.count_judgments_for_dataset.return_value = judgments
    store.chunks.list_ids_by_dataset.return_value = chunk_ids or []
    store.pipeline_runs.list_by_dataset.return_value = []
    return store


@contextmanager
def _override(store: MagicMock, qdrant: MagicMock | None = None):
    _app.dependency_overrides[get_sql_store] = lambda: store
    _app.dependency_overrides[get_broker] = lambda: MagicMock()
    _app.dependency_overrides[get_qdrant_client] = lambda: qdrant or MagicMock()
    try:
        yield
    finally:
        _app.dependency_overrides.clear()


# --- prepare ---------------------------------------------------------------


def test_prepare_marks_preparing_and_seeds_sources() -> None:
    store = _make_store(_make_dataset())

    with _override(store):
        with patch(
            "backend.server.datasets.router.seed_dataset_preparation"
        ) as mock_seed:
            res = client.post(f"/datasets/{_DATASET_ID}/prepare")

    assert res.status_code == 200, res.text
    mock_seed.assert_called_once()
    # Status flips before seeding so the tracker sees an in-flight preparation.
    args, _ = store.datasets.set_preparation_status.call_args
    assert args[1] == DatasetPreparationStatus.PREPARING


def test_prepare_is_refused_while_already_preparing() -> None:
    store = _make_store(_make_dataset(DatasetPreparationStatus.PREPARING))

    with _override(store):
        with patch(
            "backend.server.datasets.router.seed_dataset_preparation"
        ) as mock_seed:
            res = client.post(f"/datasets/{_DATASET_ID}/prepare")

    assert res.status_code == 409
    mock_seed.assert_not_called()


def test_prepare_404_when_dataset_missing() -> None:
    store = _make_store(None)

    with _override(store):
        res = client.post(f"/datasets/{_DATASET_ID}/prepare")

    assert res.status_code == 404


# --- corpus reset on re-prepare --------------------------------------------


def test_prepare_clears_the_previous_corpus_before_seeding() -> None:
    """A re-prepare must start clean.

    Without this the old crawl targets survive and ``validate_source`` dedups
    every new seed against them, so preparation silently does nothing.
    """
    store = _make_store(_make_dataset(DatasetPreparationStatus.PREPARED))

    with _override(store):
        with patch(
            "backend.server.datasets.router.seed_dataset_preparation"
        ) as mock_seed:
            with patch("backend.server.datasets.reset.delete_dataset_files") as rm:
                res = client.post(f"/datasets/{_DATASET_ID}/prepare")

    assert res.status_code == 200, res.text
    store.datasets.purge_prepared_corpus.assert_called_once_with(_DATASET_ID)
    rm.assert_called_once_with(str(_DATASET_ID))
    mock_seed.assert_called_once()


def _qdrant_listing(*names: str) -> MagicMock:
    """A Qdrant client whose get_collections() reports *names*."""

    # ``name`` is a MagicMock constructor kwarg, so it has to be assigned after
    # construction to become a plain attribute rather than the mock's own name.
    def _collection(name: str) -> MagicMock:
        collection = MagicMock()
        collection.name = name
        return collection

    qdrant = MagicMock()
    qdrant.get_collections.return_value.collections = [
        _collection(name) for name in names
    ]
    return qdrant


def test_prepare_deletes_the_datasets_vectors_from_its_run_collections() -> None:
    chunk_ids = [uuid.uuid4(), uuid.uuid4()]
    store = _make_store(
        _make_dataset(DatasetPreparationStatus.PREPARED), chunk_ids=chunk_ids
    )
    run = MagicMock()
    run.actor_configs = {"vector_store": {"collection": "BASE_old_name_ollama_qwen3"}}
    store.pipeline_runs.list_by_dataset.return_value = [run]

    # Two collections live under this dataset's prefix: one built by a model
    # whose run row still exists, and one left by the legacy model-agnostic
    # naming scheme. A collection belonging to another dataset must be ignored.
    qdrant = _qdrant_listing(
        "BASE_estonian-laws_mock_mock_d1024",
        "BASE_estonian-laws_qwen_embed_8b",
        "BASE_other-dataset_ollama_qwen3",
    )

    vector_store = MagicMock()
    with _override(store, qdrant):
        with patch("backend.server.datasets.router.seed_dataset_preparation"):
            with patch("backend.server.datasets.reset.delete_dataset_files"):
                with patch(
                    "backend.server.datasets.reset.VectorStore",
                    return_value=vector_store,
                ) as mock_vs:
                    res = client.post(f"/datasets/{_DATASET_ID}/prepare")

    assert res.status_code == 200, res.text
    # Every collection this dataset could have vectors in: the one its run
    # recorded (renaming a dataset must not strand vectors written under the old
    # name), plus every collection currently under its prefix — including the
    # legacy-named one, which no naming rule can reconstruct any more.
    collections = {kwargs["collection"] for _, kwargs in mock_vs.call_args_list}
    assert collections == {
        "BASE_old_name_ollama_qwen3",
        "BASE_estonian-laws_mock_mock_d1024",
        "BASE_estonian-laws_qwen_embed_8b",
    }
    # Points are addressed by chunk id, never by dropping a shared collection.
    for call in vector_store.delete_points.call_args_list:
        assert call.args[0] == [str(c) for c in chunk_ids]


def test_prepare_refuses_when_relevance_judgments_would_be_lost() -> None:
    store = _make_store(_make_dataset(DatasetPreparationStatus.PREPARED), judgments=7)

    with _override(store):
        with patch(
            "backend.server.datasets.router.seed_dataset_preparation"
        ) as mock_seed:
            res = client.post(f"/datasets/{_DATASET_ID}/prepare")

    assert res.status_code == 409
    assert "7 relevance judgment" in res.json()["detail"]
    # Nothing was destroyed and the dataset never left its previous status.
    store.datasets.purge_prepared_corpus.assert_not_called()
    store.datasets.set_preparation_status.assert_not_called()
    mock_seed.assert_not_called()


def test_prepare_with_force_proceeds_despite_judgments() -> None:
    store = _make_store(_make_dataset(DatasetPreparationStatus.PREPARED), judgments=7)

    with _override(store):
        with patch("backend.server.datasets.router.seed_dataset_preparation"):
            with patch("backend.server.datasets.reset.delete_dataset_files"):
                res = client.post(f"/datasets/{_DATASET_ID}/prepare?force=true")

    assert res.status_code == 200, res.text
    store.datasets.purge_prepared_corpus.assert_called_once_with(_DATASET_ID)


def test_prepare_aborts_without_deleting_rows_when_qdrant_fails() -> None:
    """A vector-store outage must not leave undeletable orphan vectors.

    The chunk rows are the only record of which points belong to the dataset, so
    deleting them after a failed vector purge would strand those points forever.
    """
    store = _make_store(
        _make_dataset(DatasetPreparationStatus.PREPARED), chunk_ids=[uuid.uuid4()]
    )
    run = MagicMock()
    run.actor_configs = {"vector_store": {"collection": "BASE_estonian-laws_ollama_q"}}
    store.pipeline_runs.list_by_dataset.return_value = [run]

    vector_store = MagicMock()
    vector_store.delete_points.side_effect = RuntimeError("qdrant down")

    with _override(store, _qdrant_listing()):
        with patch(
            "backend.server.datasets.router.seed_dataset_preparation"
        ) as mock_seed:
            with patch(
                "backend.server.datasets.reset.VectorStore",
                return_value=vector_store,
            ):
                res = client.post(f"/datasets/{_DATASET_ID}/prepare")

    assert res.status_code == 503
    store.datasets.purge_prepared_corpus.assert_not_called()
    mock_seed.assert_not_called()


def test_prepare_aborts_when_the_collection_listing_fails() -> None:
    """Not knowing which collections exist is itself a reason to abort.

    Collection names now carry the model that built them, so a dataset can own
    several. If Qdrant cannot be listed, the set of collections holding this
    dataset's vectors is unknown — purging the chunk rows anyway would make
    whatever was missed permanently unreachable.
    """
    store = _make_store(
        _make_dataset(DatasetPreparationStatus.PREPARED), chunk_ids=[uuid.uuid4()]
    )
    qdrant = MagicMock()
    qdrant.get_collections.side_effect = RuntimeError("qdrant down")

    with _override(store, qdrant):
        with patch(
            "backend.server.datasets.router.seed_dataset_preparation"
        ) as mock_seed:
            res = client.post(f"/datasets/{_DATASET_ID}/prepare")

    assert res.status_code == 503
    store.datasets.purge_prepared_corpus.assert_not_called()
    mock_seed.assert_not_called()


def test_prepare_reset_is_scoped_to_the_dataset_being_prepared() -> None:
    """Every reset query carries this dataset's id — cleanup is never global."""
    store = _make_store(
        _make_dataset(DatasetPreparationStatus.PREPARED), chunk_ids=[uuid.uuid4()]
    )

    with _override(store):
        with patch("backend.server.datasets.router.seed_dataset_preparation"):
            with patch("backend.server.datasets.reset.delete_dataset_files"):
                with patch("backend.server.datasets.reset.VectorStore"):
                    client.post(f"/datasets/{_DATASET_ID}/prepare")

    store.chunks.list_ids_by_dataset.assert_called_once_with(_DATASET_ID)
    store.pipeline_runs.list_by_dataset.assert_called_once_with(_DATASET_ID)
    store.evaluation.count_judgments_for_dataset.assert_called_once_with(_DATASET_ID)
    store.datasets.purge_prepared_corpus.assert_called_once_with(_DATASET_ID)


# --- prep-config -----------------------------------------------------------


def test_get_prep_config_returns_fully_resolved_defaults() -> None:
    store = _make_store(_make_dataset(), prep_config={})

    with _override(store):
        res = client.get(f"/datasets/{_DATASET_ID}/prep-config")

    assert res.status_code == 200
    body = res.json()
    # Every preparation block is present, filled from model defaults.
    assert set(body) == {
        "validate_source",
        "fetch_source",
        "parse_source",
        "filter_documents",
        "schedule_discovered_links",
    }


def test_updating_prep_config_invalidates_the_prepared_corpus() -> None:
    """Changing fetch/parse/crawl/filter settings makes the corpus stale."""
    store = _make_store(_make_dataset(DatasetPreparationStatus.PREPARED))

    with _override(store):
        res = client.put(
            f"/datasets/{_DATASET_ID}/prep-config",
            json={"parse_source": {"parser": "html"}},
        )

    assert res.status_code == 200, res.text
    # set_prep_config is the repo call that resets status to not_prepared.
    store.datasets.set_prep_config.assert_called_once()
    stored = store.datasets.set_prep_config.call_args[0][1]
    assert stored["parse_source"]["parser"] == "html"


def test_prep_config_update_refused_during_preparation() -> None:
    store = _make_store(_make_dataset(DatasetPreparationStatus.PREPARING))

    with _override(store):
        res = client.put(
            f"/datasets/{_DATASET_ID}/prep-config",
            json={"parse_source": {"parser": "html"}},
        )

    assert res.status_code == 409
    store.datasets.set_prep_config.assert_not_called()


# --- preparation state on the dataset response -----------------------------


def test_dataset_response_exposes_preparation_state() -> None:
    """The UI gates its Prepare action on these, so they must be on the wire.

    Without them the datasets page cannot tell a prepared dataset from an
    unprepared one, and would offer to launch pipelines that the server rejects.
    """
    dataset = _make_dataset(DatasetPreparationStatus.PREPARED_WITH_ERRORS)
    dataset.preparation_generation = 3
    dataset.corpus_fingerprint = "abc123"
    store = _make_store(dataset)

    with _override(store):
        res = client.get(f"/datasets/{_DATASET_ID}")

    assert res.status_code == 200, res.text
    body = res.json()
    assert body["preparationStatus"] == "prepared_with_errors"
    assert body["preparationGeneration"] == 3
    assert body["corpusFingerprint"] == "abc123"


# --- preparation progress (targets) ----------------------------------------


def _make_target(status: str, url: str = "https://example.com/a"):
    from backend.shared.models.crawl_target import CrawlTarget

    return CrawlTarget(
        id=uuid.uuid4(),
        dataset_id=_DATASET_ID,
        original_url=url,
        normalized_url=url,
        status=status,
    )


def test_targets_are_listed_for_the_dataset_not_a_pipeline() -> None:
    store = _make_store(_make_dataset())
    store.crawl_targets.count_by_dataset.return_value = 2
    store.crawl_targets.list_by_dataset.return_value = [
        _make_target("parsed"),
        _make_target("failed_permanent", "https://example.com/b"),
    ]

    with _override(store):
        res = client.get(f"/datasets/{_DATASET_ID}/targets")

    assert res.status_code == 200, res.text
    body = res.json()
    assert body["total"] == 2
    assert [i["status"] for i in body["items"]] == ["parsed", "failed_permanent"]
    # Scoped by dataset — a pipeline-scoped lookup would return nothing now
    # that preparation never writes pipeline_id.
    store.crawl_targets.list_by_dataset.assert_called_once()


def test_targets_404_when_dataset_missing() -> None:
    store = _make_store(None)

    with _override(store):
        res = client.get(f"/datasets/{_DATASET_ID}/targets")

    assert res.status_code == 404
