"""``VectorStore.delete_points`` — the vector half of a corpus reset.

One collection can hold several pipeline runs' vectors, and a collection name is
derived from the (mutable, non-unique) dataset name, so deletion must address
individual points by id. These tests pin that contract, plus the batching and
the missing-collection no-op.
"""

from __future__ import annotations

from backend.shared.storage.vector.vector_store import VectorStore


class _FakeClient:
    def __init__(self, *, exists: bool = True) -> None:
        self.exists = exists
        self.deleted: list[list[str]] = []
        self.dropped: list[str] = []

    def collection_exists(self, collection_name: str) -> bool:
        return self.exists

    def delete(self, *, collection_name: str, points_selector, wait: bool) -> None:
        self.deleted.append(list(points_selector.points))

    def delete_collection(self, collection: str) -> None:
        self.dropped.append(collection)


def _store(client: _FakeClient) -> VectorStore:
    return VectorStore(collection="BASE_laws_qwen_embed_8b", client=client)


def test_deletes_the_given_point_ids_and_never_the_collection() -> None:
    client = _FakeClient()
    ids = ["a", "b", "c"]

    assert _store(client).delete_points(ids) == 3
    assert client.deleted == [ids]
    # Dropping the collection would take other runs' vectors with it.
    assert client.dropped == []


def test_large_id_lists_are_batched() -> None:
    client = _FakeClient()
    ids = [str(n) for n in range(1200)]

    assert _store(client).delete_points(ids, batch_size=500) == 1200
    assert [len(batch) for batch in client.deleted] == [500, 500, 200]
    assert [point for batch in client.deleted for point in batch] == ids


def test_missing_collection_is_a_no_op() -> None:
    client = _FakeClient(exists=False)

    assert _store(client).delete_points(["a"]) == 0
    assert client.deleted == []


def test_empty_id_list_never_touches_qdrant() -> None:
    client = _FakeClient()

    assert _store(client).delete_points([]) == 0
    assert client.deleted == []
