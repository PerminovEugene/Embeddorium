from __future__ import annotations

import uuid
from datetime import datetime

from typing import Optional

from sqlalchemy import (
    DateTime,
    Text,
    text as sql_text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from backend.shared.storage.sql.models.base import Base


class SearchORM(Base):
    __tablename__ = "searches"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    # The pipeline run whose collection/embedding model this query was run
    # against. FK to pipeline_runs(id) ON DELETE CASCADE.
    pipeline_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    # The Search Query this execution was launched with. FK to
    # search_queries(id) ON DELETE SET NULL — deleting a query must not delete
    # the history of executions that used it.
    query_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True), nullable=True
    )
    # Immutable snapshot of the query text as executed. Editing or deleting the
    # Search Query afterwards can never rewrite what this execution asked.
    query_text: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=sql_text("''")
    )
    # e.g. {"top_n": 10, "search_method": "embedding"}.
    search_config: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        server_default=sql_text("'{}'::jsonb"),
    )
    # The list of final result hits returned for this query.
    results: Mapped[list] = mapped_column(
        JSONB,
        nullable=False,
        server_default=sql_text("'[]'::jsonb"),
    )
    # Snapshot of every pipeline stage's ranking (per-retriever candidates,
    # fused pool, reranked pool, final results) plus per-stage timing/metadata.
    # Empty for rows created before staged search existed.
    stages: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        server_default=sql_text("'{}'::jsonb"),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=sql_text("now()"),
    )
