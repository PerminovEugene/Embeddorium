from __future__ import annotations

import uuid
from datetime import datetime
from enum import StrEnum
from typing import Optional

from pydantic import BaseModel


class PipelineDocumentStatus(StrEnum):
    """Indexing lifecycle of one canonical Dataset document *within one
    pipeline*.

    This is the pipeline-owned counterpart to the Dataset's canonical
    ``Document``. Chunking/embedding progress lives here — never on the
    Dataset's ``CrawlTarget`` — so:

    * two pipelines can index the same document concurrently, each with its own
      row and its own chunk set;
    * retrying or rebuilding one pipeline touches only its rows;
    * deleting a pipeline deletes its ``PipelineDocument`` rows (and their
      chunks) without touching the Dataset's canonical documents.
    """

    PENDING = "pending"
    CHUNKING = "chunking"
    CHUNKED = "chunked"
    EMBEDDING = "embedding"
    EMBEDDED = "embedded"
    FAILED = "failed"


# Statuses a pipeline document should NOT be re-enqueued from by the launcher.
TERMINAL_OR_ACTIVE_PIPELINE_DOC_STATUSES = frozenset(
    s for s in PipelineDocumentStatus if s != PipelineDocumentStatus.FAILED
)


class PipelineDocument(BaseModel):
    """A pipeline's indexing state for one canonical Dataset document.

    Uniquely identified by ``(pipeline_id, document_id)``. Chunk offsets on the
    chunks produced for this row continue to refer to the canonical parsed
    Dataset document (``document.text_path``), which is what lets future
    evaluation address relevant spans by stable document identity independent of
    any pipeline's chunk ids.
    """

    id: Optional[uuid.UUID] = None

    pipeline_id: uuid.UUID
    document_id: uuid.UUID

    status: PipelineDocumentStatus = PipelineDocumentStatus.PENDING

    error: Optional[str] = None

    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
    # Set when the row reaches EMBEDDED (its document's chunks are all embedded
    # for this pipeline). None until then.
    completed_at: Optional[datetime] = None
