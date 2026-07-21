"""ORM models for the retrieval-evaluation domain (migration 038).

Mirrors ``backend/shared/models/evaluation.py``; the mapping between the two
lives in ``model_to_dto.py``, per the repository's storage conventions.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Optional

from sqlalchemy import (
    Boolean,
    DateTime,
    Float,
    Integer,
    Text,
    text as sql_text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from backend.shared.storage.sql.models.base import Base


class EvaluationSetORM(Base):
    __tablename__ = "evaluation_sets"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    # An Evaluation Set is owned by exactly one prepared Dataset: its judgments
    # are character offsets into *that* Dataset's documents.
    dataset_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=sql_text("''")
    )
    # Corpus provenance pinned at annotation time; compared against the
    # Dataset's current values to detect staleness.
    corpus_generation: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default=sql_text("0")
    )
    corpus_fingerprint: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=sql_text("now()")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=sql_text("now()")
    )


class EvaluationCaseORM(Base):
    __tablename__ = "evaluation_cases"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    evaluation_set_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False
    )
    # FK to search_queries with ON DELETE RESTRICT (see migration 038): a query
    # referenced by a case cannot be deleted out from under it.
    query_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    # Only ever set by an explicit user assertion that the Dataset has no answer.
    # Distinct from "not annotated yet".
    no_relevant_passage: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=sql_text("false")
    )
    notes: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=sql_text("''")
    )
    position: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default=sql_text("0")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=sql_text("now()")
    )


class RelevanceJudgmentORM(Base):
    __tablename__ = "relevance_judgments"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    case_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    # The canonical parsed Dataset document — never a pipeline chunk.
    document_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    # Canonical character offsets: start inclusive, end exclusive.
    start_offset: Mapped[int] = mapped_column(Integer, nullable=False)
    end_offset: Mapped[int] = mapped_column(Integer, nullable=False)
    # Integrity marker: re-slicing and re-hashing detects that the text moved.
    quote: Mapped[str] = mapped_column(Text, nullable=False)
    quote_hash: Mapped[str] = mapped_column(Text, nullable=False)
    structural_path: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # 3 = highly relevant, 2 = relevant, 1 = partially relevant.
    grade: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default=sql_text("2")
    )
    note: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=sql_text("''")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=sql_text("now()")
    )


class EvaluationRunORM(Base):
    __tablename__ = "evaluation_runs"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    evaluation_set_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False
    )
    dataset_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    corpus_generation: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default=sql_text("0")
    )
    corpus_fingerprint: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    status: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=sql_text("'pending'")
    )
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # Immutable execution snapshot (pipelines, retrieval method, top-K, fusion,
    # reranking, matching policy) — what makes a completed run reproducible.
    config: Mapped[dict] = mapped_column(
        JSONB, nullable=False, server_default=sql_text("'{}'::jsonb")
    )
    metrics: Mapped[dict] = mapped_column(
        JSONB, nullable=False, server_default=sql_text("'{}'::jsonb")
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=sql_text("now()")
    )
    started_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    completed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


class EvaluationRunResultORM(Base):
    __tablename__ = "evaluation_run_results"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    run_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    # Deliberately not a FK: deleting a pipeline must not delete the record of
    # how it scored. pipeline_name preserves the label.
    pipeline_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    pipeline_name: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=sql_text("''")
    )
    case_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True), nullable=True
    )
    query_id: Mapped[Optional[uuid.UUID]] = mapped_column(
        UUID(as_uuid=True), nullable=True
    )
    query_text: Mapped[str] = mapped_column(
        Text, nullable=False, server_default=sql_text("''")
    )
    # Retrieved hits in rank order, each annotated with its match decision.
    results: Mapped[list] = mapped_column(
        JSONB, nullable=False, server_default=sql_text("'[]'::jsonb")
    )
    metrics: Mapped[dict] = mapped_column(
        JSONB, nullable=False, server_default=sql_text("'{}'::jsonb")
    )
    latency_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    rerank_latency_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    result_count: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default=sql_text("0")
    )
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=sql_text("now()")
    )
