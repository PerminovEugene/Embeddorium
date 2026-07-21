"""Typed payloads for the inter-stage messages of the two ingestion workflows.

The system has two independent workflows with two different scopes:

**Dataset preparation** (validate → fetch → filter → parse → schedule links) is
scoped by ``dataset_id`` and keyed by ``crawl_target_id`` — the frontier entry
being prepared. These stages read the Dataset's ``prep_config`` and write the
Dataset's canonical documents. They never chunk or embed.

**Pipeline indexing** (chunk → schedule embeddings → embed) is scoped by
``pipeline_id`` and keyed by ``document_id`` — a canonical Dataset document the
pipeline is indexing. These stages never fetch or parse; they read prepared
documents and write only pipeline-owned derived data.

Keeping the wire payload minimal (ids only) avoids carrying large or stale data
through RabbitMQ; each stage looks up what it needs from the store.
"""

from dataclasses import dataclass
from typing import Optional
from uuid import UUID


@dataclass(frozen=True)
class _PreparationStagePayload:
    """Base for Dataset-preparation stages, keyed by the crawl frontier entry."""

    crawl_target_id: UUID
    # Scopes preparation to the owning Dataset; actors load the Dataset's
    # prep_config and write artifacts under the Dataset namespace by this id.
    dataset_id: Optional[str] = None

    def to_actor_kwargs(self) -> dict:
        return {
            "crawl_target_id": str(self.crawl_target_id),
            "dataset_id": self.dataset_id,
        }

    @classmethod
    def from_actor_kwargs(
        cls,
        *,
        crawl_target_id: str,
        dataset_id: Optional[str] = None,
    ):
        return cls(
            crawl_target_id=UUID(crawl_target_id),
            dataset_id=dataset_id,
        )


@dataclass(frozen=True)
class FilterDocumentsPayload(_PreparationStagePayload):
    pass


@dataclass(frozen=True)
class ParseSourcePayload(_PreparationStagePayload):
    pass


@dataclass(frozen=True)
class ScheduleDiscoveredLinksPayload(_PreparationStagePayload):
    pass


@dataclass(frozen=True)
class _IndexingStagePayload:
    """Base for pipeline-indexing stages, keyed by the canonical document.

    Indexing works off ``document_id`` (a Dataset document) rather than a crawl
    target: the same prepared document is indexed independently by any number of
    pipelines, and progress for each is tracked on ``pipeline_documents``.
    """

    document_id: UUID
    pipeline_id: str

    def to_actor_kwargs(self) -> dict:
        return {
            "document_id": str(self.document_id),
            "pipeline_id": self.pipeline_id,
        }

    @classmethod
    def from_actor_kwargs(cls, *, document_id: str, pipeline_id: str):
        return cls(document_id=UUID(document_id), pipeline_id=pipeline_id)


@dataclass(frozen=True)
class ChunkDocumentPayload(_IndexingStagePayload):
    pass


@dataclass(frozen=True)
class ScheduleEmbeddingsPayload(_IndexingStagePayload):
    pass


@dataclass(frozen=True)
class TrackPipelineStatusPayload:
    """Message that pokes ``track_pipeline_status`` to re-check a run.

    Carries no document id — the tracker re-derives completion from the DB
    (``pipeline_documents`` + the run's embed counters) by run id alone.
    """

    pipeline_id: UUID

    def to_actor_kwargs(self) -> dict:
        return {"pipeline_id": str(self.pipeline_id)}

    @classmethod
    def from_actor_kwargs(cls, *, pipeline_id: str) -> "TrackPipelineStatusPayload":
        return cls(pipeline_id=UUID(pipeline_id))


@dataclass(frozen=True)
class TrackDatasetPreparationPayload:
    """Message that pokes ``track_dataset_preparation`` to re-check a Dataset.

    The preparation-side counterpart of ``TrackPipelineStatusPayload``: the
    tracker re-derives "is the frontier drained?" from ``crawl_targets`` by
    dataset id alone.
    """

    dataset_id: UUID

    def to_actor_kwargs(self) -> dict:
        return {"dataset_id": str(self.dataset_id)}

    @classmethod
    def from_actor_kwargs(cls, *, dataset_id: str) -> "TrackDatasetPreparationPayload":
        return cls(dataset_id=UUID(dataset_id))
