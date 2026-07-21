"""Collection creation must never assume a vector size, and must catch clashes.

The last line of defence behind model-derived collection naming: if a run does
somehow point at a collection sized for another model, that has to surface here
with an explanation rather than as Qdrant's bare ``400 Vector dimension error``
from the first upsert.
"""

from __future__ import annotations

from unittest.mock import MagicMock

import pytest
from qdrant_client.models import Distance

from backend.shared.storage.vector.vector_store import (
    VectorDimensionMismatch,
    VectorStore,
)


def _client(existing: dict[str, int] | None = None) -> MagicMock:
    """A Qdrant client reporting *existing* collections as ``{name: dimension}``."""
    existing = existing or {}

    def _collection(name: str) -> MagicMock:
        collection = MagicMock()
        collection.name = name
        return collection

    client = MagicMock()
    client.get_collections.return_value.collections = [
        _collection(name) for name in existing
    ]
    client.get_collection.side_effect = lambda name: MagicMock(
        **{"config.params.vectors.size": existing[name]}
    )
    return client


def test_missing_collection_is_created_at_the_models_dimension() -> None:
    client = _client()
    VectorStore(collection="kb", client=client).create_collection(1024)

    kwargs = client.create_collection.call_args.kwargs
    assert kwargs["collection_name"] == "kb"
    assert kwargs["vectors_config"].size == 1024


def test_the_requested_distance_is_used() -> None:
    client = _client()
    VectorStore(collection="kb", client=client).create_collection(8, Distance.DOT)
    assert client.create_collection.call_args.kwargs["vectors_config"].distance == (
        Distance.DOT
    )


def test_an_existing_matching_collection_is_left_alone() -> None:
    """Recreating it would silently drop every vector already indexed."""
    client = _client({"kb": 1024})
    VectorStore(collection="kb", client=client).create_collection(1024)
    client.create_collection.assert_not_called()


def test_an_existing_collection_of_another_dimension_raises() -> None:
    client = _client({"kb": 4096})
    store = VectorStore(collection="kb", client=client)

    with pytest.raises(VectorDimensionMismatch) as exc:
        store.create_collection(1024)

    # The message has to name both sizes: that is the whole diagnostic value
    # over Qdrant's own error, which arrives detached from the run that caused it.
    assert "4096" in str(exc.value)
    assert "1024" in str(exc.value)
    client.create_collection.assert_not_called()


def test_vector_size_has_no_default() -> None:
    """Assuming a size is how a collection ends up sized for the wrong model."""
    store = VectorStore(collection="kb", client=_client())
    with pytest.raises(TypeError):
        store.create_collection()
