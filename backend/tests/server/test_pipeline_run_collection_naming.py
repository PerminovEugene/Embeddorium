"""Run creation names the collection after the model that will fill it.

A run's ``vector_store.collection`` is decided once, here, and read back
unchanged by both the embed actor and the search path. If that name does not
vary with the selected model, picking a smaller model reuses the previous
model's collection and every upsert fails on the fixed dimension.
"""

from __future__ import annotations

import os
import uuid
from contextlib import contextmanager
from unittest.mock import MagicMock, patch

import pytest

os.environ.setdefault("POSTGRES_USER", "test")
os.environ.setdefault("POSTGRES_PASSWORD", "test")
os.environ.setdefault("POSTGRES_DB", "test")
os.environ.setdefault("RABBITMQ_USER", "test")
os.environ.setdefault("RABBITMQ_PASSWORD", "test")

from fastapi import HTTPException  # noqa: E402

from backend.plugins.provider_types.ollama.model_types.embedding import (  # noqa: E402
    OllamaEmbedding,
)
from backend.server.pipeline.schemas import PipelineRunIn  # noqa: E402
from backend.server.pipeline.service.create import (  # noqa: E402
    create_pipeline_run,
)
from backend.shared.models import Provider, WebDataset  # noqa: E402

_DATASET_ID = uuid.uuid4()
_PROVIDER_ID = uuid.uuid4()


def _dataset() -> WebDataset:
    return WebDataset(
        id=_DATASET_ID,
        name="laws",
        source_type="web",
        url="https://example.com",
    )


def _provider(provider_type: str = "mock", **config) -> Provider:
    return Provider(
        id=_PROVIDER_ID,
        name=f"{provider_type}-embed",
        model_type="embedding",
        provider_type=provider_type,
        config=config,
    )


def _store(provider: Provider) -> MagicMock:
    store = MagicMock()
    store.datasets.get.return_value = _dataset()
    store.providers.get.return_value = provider
    # create() echoes the run back, so the recorded config is inspectable.
    store.pipeline_runs.create.side_effect = lambda run: run.model_copy(
        update={"id": uuid.uuid4()}
    )
    return store


@contextmanager
def _probed(dimension: int | Exception):
    """Make the remote handlers report *dimension* instead of calling a server.

    Patched on ``OllamaEmbedding`` itself, not the base handler: it overrides
    ``build_embed_client``, so a base-class patch would let the test embed
    against whatever Ollama happens to be running on the machine.
    """
    client = MagicMock()
    if isinstance(dimension, Exception):
        client.get_embedding_dimension.side_effect = dimension
    else:
        client.get_embedding_dimension.return_value = dimension
    with patch.object(OllamaEmbedding, "build_embed_client", return_value=client):
        yield


def _vector_store_config(provider: Provider) -> dict:
    store = _store(provider)
    payload = PipelineRunIn(
        dataset_id=_DATASET_ID,
        actor_settings={"embed_chunks": {"provider": str(_PROVIDER_ID)}},
    )
    create_pipeline_run(store, payload)
    run = store.pipeline_runs.create.call_args.args[0]
    return run.actor_configs["vector_store"]


# --- the regression --------------------------------------------------------


def test_two_mock_dimensions_get_different_collections() -> None:
    """The exact clash from the bug report: same name, incompatible dimensions."""
    small = _vector_store_config(_provider("mock", mock_dim=1024))["collection"]
    large = _vector_store_config(_provider("mock", mock_dim=4096))["collection"]
    assert small != large


def test_two_ollama_models_get_different_collections() -> None:
    with _probed(1024):
        a = _vector_store_config(_provider("ollama", model_name="bge-m3"))["collection"]
        b = _vector_store_config(_provider("ollama", model_name="qwen3-embedding"))[
            "collection"
        ]
    assert a != b


def test_one_model_resized_behind_its_name_gets_a_new_collection() -> None:
    """An Ollama tag can be re-pulled onto a model of another size.

    The name alone cannot catch that, which is why the measured dimension is
    part of it.
    """
    provider = _provider("ollama", model_name="bge-m3")
    with _probed(1024):
        before = _vector_store_config(provider)["collection"]
    with _probed(4096):
        after = _vector_store_config(provider)["collection"]
    assert before != after


# --- what is recorded ------------------------------------------------------


def test_the_collection_carries_dataset_model_and_dimension() -> None:
    with _probed(1024):
        cfg = _vector_store_config(_provider("ollama", model_name="bge-m3"))
    assert cfg["collection"] == "BASE_laws_ollama_bge-m3_d1024"


def test_the_mock_dimension_comes_from_its_config() -> None:
    cfg = _vector_store_config(_provider("mock", mock_dim=1024))
    assert cfg["dimension"] == 1024
    assert cfg["collection"] == "BASE_laws_mock_mock_d1024"


def test_the_measured_dimension_is_recorded() -> None:
    """Recorded so the embed actor can detect a provider edited after creation."""
    with _probed(1024):
        cfg = _vector_store_config(_provider("ollama", model_name="bge-m3"))
    assert cfg["dimension"] == 1024


def test_an_unreachable_provider_is_refused_rather_than_named_around() -> None:
    """Falling back would name a *second* collection for the same model.

    The dimension is part of the name, so a run created while the provider was
    down would index into a different collection than one created while it was
    up — splitting a single model's vectors in two.
    """
    store = _store(_provider("ollama", model_name="bge-m3"))
    payload = PipelineRunIn(
        dataset_id=_DATASET_ID,
        actor_settings={"embed_chunks": {"provider": str(_PROVIDER_ID)}},
    )

    with _probed(ConnectionError("ollama down")):
        with pytest.raises(HTTPException) as exc:
            create_pipeline_run(store, payload)

    assert exc.value.status_code == 503
    store.pipeline_runs.create.assert_not_called()


def test_an_unresolvable_provider_is_refused_at_creation() -> None:
    """A run that can never embed must not be persisted."""
    store = _store(_provider("no-such-provider-type"))
    payload = PipelineRunIn(
        dataset_id=_DATASET_ID,
        actor_settings={"embed_chunks": {"provider": str(_PROVIDER_ID)}},
    )

    with pytest.raises(HTTPException) as exc:
        create_pipeline_run(store, payload)

    assert exc.value.status_code == 400
    store.pipeline_runs.create.assert_not_called()
