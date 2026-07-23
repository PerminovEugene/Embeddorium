"""camelCase API schemas for the ``/pipeline-runs`` endpoints.

Request/response bodies use camelCase to match the frontend convention; route
handlers translate to/from the snake_case domain models in
``backend.shared.models``. These are pure API-layer types — no business logic.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from backend.shared.models import PipelineDocument, PipelineRun


class _CamelModel(BaseModel):
    """Base for API schemas: camelCase on the wire, snake_case in Python."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class PipelineRunIn(_CamelModel):
    """Request body for creating a pipeline run.

    ``actor_settings`` carries the form's full per-actor configuration, keyed
    by actor key with camelCase setting keys inside, e.g.::

        {
          "chunk_document": {"strategy": "section", "chunkSize": 1200, ...},
          "embed_chunks": {"providerId": "<uuid>", "similarity": "cosine"},
          "fetch_source": {"verifyTls": true, "timeoutSeconds": 30, ...},
          ...
        }

    The route resolves it into a typed ``PipelineActorConfigs`` snapshot.
    ``embed_chunks.providerId`` is required (validated in the route) because
    every run must have an embedding provider.
    """

    name: Optional[str] = None
    dataset_id: uuid.UUID
    actor_settings: Dict[str, Dict[str, Any]] = Field(default_factory=dict)


class PipelineRunOut(_CamelModel):
    """Response body for a pipeline run.

    The embedding provider snapshot lives inside ``actor_configs.embed_chunks``
    rather than at the top level; callers should read it from there.

    ``chunks_embedded`` / ``chunks_pending`` are derived at read time from a
    ``document_chunks`` aggregate (see ``ChunkRepository.status_counts_for_pipeline``)
    rather than stored counters — consistent with how ``chunk_count`` on
    ``PipelineRunDocumentOut`` is already computed via a join — so they always
    reflect the live chunk table. They default to 0 for callers that don't
    populate them (e.g. the run list), where per-run chunk progress isn't
    shown.
    """

    id: uuid.UUID
    name: Optional[str] = None
    dataset: Dict[str, Any]
    actor_configs: Dict[str, Any]
    # The vector size the run's collection was built for. Surfaced so the search
    # pipeline context summary can show the embedding dimensions.
    dimension: Optional[int] = None
    status: str
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    created_at: Optional[datetime] = None
    chunks_embedded: int = 0
    chunks_pending: int = 0


class PipelineRunStatusIn(_CamelModel):
    """Request body for ``PATCH /pipeline-runs/{id}`` — update status only.

    Allows an operator (or future tooling) to manually advance a run to any
    valid lifecycle state.  Terminal statuses (``"completed"`` / ``"failed"``)
    cause the handler to set ``finished_at`` automatically.
    """

    status: Literal["pending", "running", "completed", "failed"]


class PipelineRunDocumentOut(_CamelModel):
    """One document's indexing progress within a pipeline run.

    A run indexes canonical Dataset documents, so this — not a crawl target —
    is its unit of progress. ``sourceUrl`` comes from the canonical document
    (a pipeline document has no URL of its own) and ``chunkCount`` is scoped to
    this pipeline, so two pipelines indexing the same document report their own
    chunk counts.
    """

    id: uuid.UUID
    document_id: uuid.UUID
    source_url: str
    status: str
    error: Optional[str] = None
    chunk_count: int
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
    # Set once the document is fully embedded for this pipeline; None while in
    # flight. The UI derives per-document indexing time as
    # (completedAt - createdAt).
    completed_at: Optional[datetime] = None


class PipelineRunDocumentsPage(_CamelModel):
    """Paginated per-document indexing progress for a single pipeline run."""

    items: List[PipelineRunDocumentOut]
    total: int
    limit: int
    offset: int


def pipeline_run_document_to_out(
    doc: PipelineDocument, source_url: str, chunk_count: int
) -> PipelineRunDocumentOut:
    """Map a domain ``PipelineDocument`` + its joined fields to the schema."""
    return PipelineRunDocumentOut(
        id=doc.id,
        document_id=doc.document_id,
        source_url=source_url,
        status=str(doc.status),
        error=doc.error,
        chunk_count=chunk_count,
        created_at=doc.created_at,
        updated_at=doc.updated_at,
        completed_at=doc.completed_at,
    )


def pipeline_run_to_out(
    run: PipelineRun,
    *,
    chunks_embedded: int = 0,
    chunks_pending: int = 0,
) -> PipelineRunOut:
    """Map a domain ``PipelineRun`` to its camelCase response schema.

    ``chunks_embedded``/``chunks_pending`` are optional because they require
    an extra aggregate query (``ChunkRepository.status_counts_for_pipeline``);
    callers that don't need per-run chunk progress (e.g. the run list) may
    omit them and get 0/0.
    """
    return PipelineRunOut(
        id=run.id,
        name=run.name,
        dataset=run.dataset,
        actor_configs=run.actor_configs,
        # The embedding dimension is recorded inside the vector_store snapshot
        # (VectorStoreSettings.dimension), not at the top level of the run.
        dimension=(run.actor_configs or {}).get("vector_store", {}).get("dimension"),
        status=run.status,
        started_at=run.started_at,
        finished_at=run.finished_at,
        created_at=run.created_at,
        chunks_embedded=chunks_embedded,
        chunks_pending=chunks_pending,
    )
