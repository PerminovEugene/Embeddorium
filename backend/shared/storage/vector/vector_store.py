import logging
import uuid

from qdrant_client import QdrantClient
from qdrant_client.models import (
    Distance,
    FieldCondition,
    Filter,
    MatchAny,
    MatchValue,
    PointIdsList,
    PointStruct,
    VectorParams,
)

from backend.shared import config

logger = logging.getLogger(__name__)

# Maps the persisted similarity name (see VectorStoreSettings) to a Qdrant
# distance, so a run's recorded similarity drives how its collection is created.
_SIMILARITY_TO_DISTANCE = {
    "cosine": Distance.COSINE,
    "dot": Distance.DOT,
    "euclid": Distance.EUCLID,
}


def similarity_to_distance(similarity: str) -> Distance:
    """Resolve a stored similarity name to a Qdrant ``Distance`` (default cosine)."""
    return _SIMILARITY_TO_DISTANCE.get(similarity, Distance.COSINE)


def _as_record(point) -> dict:
    """Flatten a retrieved/scrolled Qdrant point into ``{"id", "vector", **payload}``.

    Embeddorium only ever writes the unnamed default vector, but Qdrant hands
    back a ``{name: vector}`` mapping for named-vector collections, so unwrap
    that shape rather than passing a dict off as a vector.
    """
    vector = point.vector
    if isinstance(vector, dict):
        vector = next(iter(vector.values()), None)
    return {
        "id": str(point.id),
        "vector": list(vector) if vector else [],
        **(point.payload or {}),
    }


class VectorDimensionMismatch(RuntimeError):
    """An existing collection's dimension disagrees with the embedding model's.

    Qdrant fixes a collection's vector size at creation time, so this is not
    recoverable by retrying: either the collection was built by a different
    model, or the run's provider config changed under it. Raised at
    collection-setup time rather than letting the mismatch surface as an opaque
    ``400 Vector dimension error`` from the first upsert.
    """


class VectorStore:
    def __init__(
        self,
        collection: str,
        url: str = config.QDRANT_URL,
        client: QdrantClient | None = None,
    ) -> None:
        # A ``QdrantClient`` owns an HTTP connection pool and is safe to share
        # process-wide, so callers that already hold one (e.g. the API server,
        # via ``Depends(get_qdrant_client)``) pass it in rather than opening a
        # fresh client per request. When omitted, one is created from ``url``.
        self.client = client or QdrantClient(url=url)
        self.collection = collection

    def create_collection(
        self, vector_size: int, distance: Distance = Distance.COSINE
    ) -> None:
        """Create the collection at *vector_size*, or verify an existing one matches.

        ``vector_size`` is required and must come from the embedding model that
        will actually write here (``EmbedClient.get_embedding_dimension``) —
        there is no sensible default, since assuming one is precisely how a
        collection ends up sized for a model other than the one indexing into
        it.

        A collection that already exists is *not* recreated (that would silently
        drop every vector in it), but its dimension is checked: a disagreement
        raises :class:`VectorDimensionMismatch` here, where the cause is still
        visible, instead of failing later inside :meth:`upsert` with Qdrant's
        bare ``expected dim`` error.
        """
        existing = [c.name for c in self.client.get_collections().collections]
        if self.collection not in existing:
            self.client.create_collection(
                collection_name=self.collection,
                vectors_config=VectorParams(size=vector_size, distance=distance),
            )
            return

        self._assert_dimension(vector_size)

    def _assert_dimension(self, vector_size: int) -> None:
        """Raise if the existing collection was created for a different dimension."""
        info = self.client.get_collection(self.collection)
        params = info.config.params.vectors
        # Named-vector collections map name -> VectorParams; Embeddorium only
        # writes the unnamed default, so anything else is not ours to validate.
        actual = getattr(params, "size", None)
        if actual is None or actual == vector_size:
            return

        raise VectorDimensionMismatch(
            f"Qdrant collection {self.collection!r} stores {actual}-dimensional "
            f"vectors but the run's embedding model produces {vector_size}. "
            "A collection's dimension is fixed when it is created, so the "
            "model that built this collection and the model embedding into it "
            "must match. Create the run with the original model, or delete the "
            "collection and re-index."
        )

    def upsert(
        self,
        vectors: list[list[float]],
        payloads: list[dict],
        ids: list[str] | None = None,
    ) -> None:
        # Deterministic ids (e.g. chunk_id) make re-embedding idempotent: the
        # same point is overwritten instead of duplicated. Falls back to random
        # ids when the caller has no stable key.
        if ids is None:
            ids = [str(uuid.uuid4()) for _ in vectors]
        points = [
            PointStruct(
                id=point_id,
                vector=vector,
                payload=payload,
            )
            for point_id, vector, payload in zip(ids, vectors, payloads)
        ]
        self.client.upsert(collection_name=self.collection, points=points)

    def search(
        self,
        query_vector: list[float],
        top_k: int = 5,
        pipeline_id: str | None = None,
    ) -> list[dict]:
        # When a pipeline_id is supplied, restrict hits to vectors whose payload
        # ``pipeline_run_id`` field matches exactly.  A single collection can
        # hold vectors from several pipeline runs, so without this filter a query
        # returns results from every run that ever wrote to the collection.
        query_filter = (
            Filter(
                must=[
                    FieldCondition(
                        key="pipeline_run_id",
                        match=MatchValue(value=str(pipeline_id)),
                    )
                ]
            )
            if pipeline_id
            else None
        )
        results = self.client.query_points(
            collection_name=self.collection,
            query=query_vector,
            limit=top_k,
            query_filter=query_filter,
        )
        return [{"score": hit.score, **hit.payload} for hit in results.points]

    def fetch_vectors(self, ids: list[str], *, batch_size: int = 256) -> list[dict]:
        """Read stored points by id, each as ``{"id", "vector", **payload}``.

        Points are keyed by ``chunk_id`` (see ``embed_chunks``), so this is how
        a caller that already knows which chunks it cares about — search hits,
        say — gets their vectors back out without a similarity query. Ids that
        no longer exist are simply absent from the result; a missing collection
        yields an empty list, matching :meth:`delete_points`.
        """
        if not ids or not self.client.collection_exists(self.collection):
            return []

        records: list[dict] = []
        for start in range(0, len(ids), batch_size):
            found = self.client.retrieve(
                collection_name=self.collection,
                ids=list(ids[start : start + batch_size]),
                with_payload=True,
                with_vectors=True,
            )
            records.extend(_as_record(point) for point in found)
        return [record for record in records if record["vector"]]

    def scroll_vectors(
        self,
        *,
        pipeline_id: str,
        limit: int,
        document_ids: list[str] | None = None,
        page_size: int = 256,
    ) -> list[dict]:
        """Read up to *limit* stored points for one pipeline run.

        Always scoped by ``pipeline_run_id`` for the same reason
        :meth:`search` is: one collection can hold several runs' vectors.
        ``document_ids``, when given, narrows further to those documents.

        This is a *bulk read*, not a query — there is no notion of relevance
        here, so the points come back in whatever order Qdrant pages them. The
        caller is expected to treat them as an unordered background population.
        """
        if limit <= 0 or not self.client.collection_exists(self.collection):
            return []

        must: list = [
            FieldCondition(
                key="pipeline_run_id", match=MatchValue(value=str(pipeline_id))
            )
        ]
        if document_ids is not None:
            if not document_ids:
                return []
            must.append(
                FieldCondition(
                    key="document_id",
                    match=MatchAny(any=[str(doc) for doc in document_ids]),
                )
            )

        records: list[dict] = []
        offset = None
        while len(records) < limit:
            points, offset = self.client.scroll(
                collection_name=self.collection,
                scroll_filter=Filter(must=must),
                limit=min(page_size, limit - len(records)),
                offset=offset,
                with_payload=True,
                with_vectors=True,
            )
            records.extend(
                record for record in map(_as_record, points) if record["vector"]
            )
            if offset is None:
                break
        return records[:limit]

    def count(self, *, pipeline_id: str) -> int:
        """How many points one pipeline run has in this collection.

        Lets a caller tell "this is everything" from "this is a truncated
        sample" after a capped :meth:`scroll_vectors`.
        """
        if not self.client.collection_exists(self.collection):
            return 0
        result = self.client.count(
            collection_name=self.collection,
            count_filter=Filter(
                must=[
                    FieldCondition(
                        key="pipeline_run_id",
                        match=MatchValue(value=str(pipeline_id)),
                    )
                ]
            ),
            exact=True,
        )
        return result.count

    def delete_points(self, ids: list[str], *, batch_size: int = 512) -> int:
        """Delete points by id; returns the number of ids submitted.

        Points are keyed by ``chunk_id`` (see ``embed_chunks``), so passing the
        chunk ids that are about to be dropped from Postgres is what keeps the
        two stores consistent. Deleting by explicit id — rather than by payload
        filter or by dropping the collection — is the only selector that stays
        strictly scoped: one collection can hold vectors from several pipeline
        runs, and a collection name is derived from the dataset *name*, which two
        datasets may share.

        A missing collection is a no-op (nothing was ever written to it); every
        other Qdrant error propagates, since silently leaving orphan vectors
        behind is exactly the failure this method exists to prevent.
        """
        if not ids:
            return 0

        if not self.client.collection_exists(self.collection):
            logger.info(
                "vector_delete_skipped collection=%s reason=collection_missing points=%d",
                self.collection,
                len(ids),
            )
            return 0

        for start in range(0, len(ids), batch_size):
            batch = ids[start : start + batch_size]
            self.client.delete(
                collection_name=self.collection,
                points_selector=PointIdsList(points=list(batch)),
                wait=True,
            )

        logger.info(
            "vector_points_deleted collection=%s points=%d",
            self.collection,
            len(ids),
        )
        return len(ids)

    def delete_collection(self) -> None:
        self.client.delete_collection(self.collection)
