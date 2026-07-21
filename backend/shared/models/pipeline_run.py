from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Dict, Literal, Optional

from pydantic import BaseModel, Field


class ChunkDocumentSettings(BaseModel):
    """Settings consumed by the ``chunk_document`` actor.

    ``chunker`` selects a chunker plugin by its registry name (see
    ``backend/plugins/chunkers``, discovered by
    ``backend.plugins.chunkers.registry``). ``settings`` carries that
    chunker's declared field values verbatim — snake_case keys, shape is
    entirely chunker-specific — and is handed straight to
    ``registry.build_chunker`` without reinterpretation. Old runs recorded
    the pre-plugin ``strategy``/``chunk_size``/``chunk_overlap`` shape;
    pydantic silently drops those unknown keys and falls back to these
    defaults, which is acceptable while the product is in beta.
    """

    chunker: str = "text_markdown"
    settings: Dict[str, Any] = Field(default_factory=dict)


class VectorStoreSettings(BaseModel):
    """Settings for the Qdrant collection vectors are upserted into.

    ``similarity`` mirrors the ``Distance`` enum used in
    ``VectorStore.create_collection``.

    ``dimension`` is the vector size the run's collection was created for, taken
    from the embedding provider itself at run-creation time (the mock reads its
    ``mock_dim``; the remote providers probe their server). Recorded so the embed
    actor can detect a provider whose config changed after the run was created,
    and left optional only so runs created before this field existed stay
    loadable — ``None`` means "unknown", never a licence to guess.
    """

    collection: str
    similarity: Literal["cosine", "dot", "euclid"]
    dimension: Optional[int] = None


class EmbedChunksSettings(BaseModel):
    """Settings consumed by the ``embed_chunks`` actor.

    ``provider`` is the full JSON snapshot (``model_dump(mode="json")``) of
    whichever ``Provider`` (Ollama/Remote/Mock) was selected at run-creation
    time.  Storing it here rather than at the top level of ``PipelineRun``
    keeps provider config co-located with the actor that uses it, and leaves
    room for other actors to carry their own provider snapshots independently.
    """

    provider: Dict


class ScheduleEmbeddingsSettings(BaseModel):
    """Settings consumed by the ``schedule_embeddings`` actor.

    ``batch_size`` is the number of chunks per emitted embed job.
    """

    batch_size: int = 32


class PipelineActorConfigs(BaseModel):
    """Per-actor configuration for an ingestion pipeline run.

    Groups the non-provider knobs by actor: ``chunk_document`` controls
    text splitting; ``vector_store`` names the Qdrant collection and its
    distance metric; ``embed_chunks`` carries the embedding provider snapshot
    (``EmbedChunksSettings.provider``) so provider config lives next to the
    actor that consumes it.

    The remaining per-actor blocks are optional with sensible defaults, so
    runs created before they existed (and runs whose dataset never exercises a
    given chain) still validate and read defaults.
    """

    chunk_document: ChunkDocumentSettings
    vector_store: VectorStoreSettings
    embed_chunks: EmbedChunksSettings
    schedule_embeddings: ScheduleEmbeddingsSettings = Field(
        default_factory=ScheduleEmbeddingsSettings
    )


class PipelineRun(BaseModel):
    """A saved launch configuration of one ingestion/RAG pipeline run.

    Stores a full snapshot of the dataset at run-creation time so the run is
    self-contained: actors can reconstruct exactly the settings used without
    re-reading global env config, and the DB-search UI can list runs with all
    relevant metadata without extra joins.

    The embedding provider snapshot is stored inside
    ``actor_configs.embed_chunks.provider`` (via ``EmbedChunksSettings``)
    rather than at the top level, because provider is an ``embed_chunks``
    concern — other actors may have their own provider configs in the future.

    Fields
    ------
    id
        Auto-assigned UUID primary key; ``None`` before the row is persisted.
    dataset
        JSON snapshot of the ``Dataset`` (web or local) this run ingests —
        captured via ``model_dump(mode="json")`` so the record survives
        schema drift.
    actor_configs
        Per-actor configuration: chunk_document + vector_store +
        embed_chunks (which carries the provider snapshot).
        Stored as an opaque dict (JSONB) but shaped by ``PipelineActorConfigs``.
    status
        Lifecycle state of the run (pending → running → completed/failed).
    started_at
        Set to ``now()`` when the first seed message is published.
    finished_at
        Set by ``track_pipeline_status`` when the run auto-completes (all
        embed batches finished and no crawl targets remain active).
    created_at
        Set by the database server on insert.
    embeddings_scheduled
        Total embed batches emitted by ``schedule_embeddings`` for this run,
        incremented exactly once per batch (see ``UnitOfWork.add_outbox``).
    embeddings_completed
        Total embed batches finished by ``embed_chunks`` for this run,
        incremented exactly once per batch. ``track_pipeline_status`` compares
        this against ``embeddings_scheduled`` to detect completion.
    """

    id: Optional[uuid.UUID] = None

    # User-supplied display name for the run.
    name: Optional[str] = None

    # Full Dataset snapshot (model_dump of WebDataset/LocalDataset).
    dataset: Dict
    # Shaped as PipelineActorConfigs, stored as an opaque dict.
    # actor_configs.embed_chunks.provider holds the Provider snapshot.
    actor_configs: Dict

    status: Literal["pending", "running", "completed", "failed"] = "pending"
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    created_at: Optional[datetime] = None

    # Embed-batch progress counters used by track_pipeline_status to detect
    # run completion; see the class docstring. Old rows lack these columns
    # pre-migration 022, so the DB server default and this model default both
    # fall back to 0.
    embeddings_scheduled: int = 0
    embeddings_completed: int = 0
