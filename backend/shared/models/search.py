from __future__ import annotations

import uuid
from datetime import datetime
from typing import Dict, List, Optional, Union

from pydantic import BaseModel, Field, field_validator

from backend.shared.models.search_config import SearchPipelineConfig, coerce_config


class Search(BaseModel):
    """One *execution* of a Search Query against a pipeline run, plus its results.

    A search execution is not a query. The query is the reusable information
    need (``SearchQuery``); this is the immutable record of running it with one
    pipeline, one variable group and one search configuration. Search Comparison
    compares these executions; Evaluation Cases reference the query instead.

    The three identity fields together say exactly what ran: *this template*
    (``query_id``), filled with *these values* (``variable_group_id``), producing
    *this text* (``rendered_text``). Keeping all three means a templated search
    is fully attributable — "every execution of template X" and "template X under
    group A vs group B" are both answerable — while remaining readable after the
    query or group has been edited or deleted.

    Fields
    ------
    id
        Auto-assigned UUID primary key; ``None`` before the row is persisted.
    pipeline_id
        The ``PipelineRun.id`` whose collection/embedding model this execution
        was run against.
    query_id
        The ``SearchQuery.id`` this execution was launched with. Nullable, and
        the FK is ``ON DELETE SET NULL``: deleting a query must not delete the
        history of executions that used it.
    variable_group_id
        The ``VariableGroup.id`` whose values were substituted into the query
        template, when one was used. ``None`` for an untemplated query, and also
        for an ad-hoc group the user never saved — in both cases
        ``rendered_text`` still records exactly what ran. FK is
        ``ON DELETE SET NULL`` for the same reason as ``query_id``.
    rendered_text
        Immutable snapshot of the text **as executed** — the query template with
        its variables already substituted. This is what keeps history honest:
        editing (or deleting) a Search Query or a Variable Group afterwards can
        never rewrite what a past execution actually asked, so completed results
        and Evaluation Runs stay reproducible and inspectable.
    search_config
        The effective stage-based configuration used
        (``retrieval``/``fusion``/``reranking``/``output``), stored as JSONB.
        Typed rather than an opaque dict, so ``search_method``/``top_k`` are
        *derived* from the stages instead of being mirrored alongside them —
        a stored config can no longer disagree with itself. Rows written by
        older builds (flat ``top_n``/``search_method``, or the nested shape plus
        those flat mirrors) are migrated on read.
    results
        The list of *final* result hits returned for this execution, stored as
        JSONB.
    stages
        Snapshot of every pipeline stage's ranking (per-retriever candidates,
        fused pool, reranked pool, final results) plus per-stage timing, so the
        Search Lab can compare how fusion/reranking reshape results. Stored as
        JSONB; empty for legacy rows created before staged search existed.
    created_at
        Set by the database server on insert.
    """

    id: Optional[uuid.UUID] = None
    pipeline_id: uuid.UUID
    query_id: Optional[uuid.UUID] = None
    variable_group_id: Optional[uuid.UUID] = None
    rendered_text: str = ""
    search_config: SearchPipelineConfig = Field(default_factory=SearchPipelineConfig)
    results: Union[List[Dict], Dict] = Field(default_factory=list)
    stages: Dict = Field(default_factory=dict)
    created_at: Optional[datetime] = None

    @field_validator("search_config", mode="before")
    @classmethod
    def _coerce_search_config(cls, value):
        """Accept a stored/legacy dict as well as an already-typed config.

        Reading history must not fail on a row an older build wrote, so this is
        the tolerant path (see ``coerce_config``). Executing a *new* search still
        goes through ``parse_config``, which rejects a bad config with a 400.
        """
        return coerce_config(value)
