from __future__ import annotations

import uuid
from datetime import datetime
from typing import Dict, List, Optional, Union

from pydantic import BaseModel, Field


class Search(BaseModel):
    """One *execution* of a Search Query against a pipeline run, plus its results.

    A search execution is not a query. The query is the reusable information
    need (``SearchQuery``); this is the immutable record of running it with one
    pipeline and one search configuration. Search Comparison compares these
    executions; Evaluation Cases reference the query instead.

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
    query_text
        Immutable snapshot of the query text **as executed**. This is what keeps
        history honest — editing (or deleting) a Search Query afterwards can
        never rewrite what a past execution actually asked, so completed results
        and Evaluation Runs stay reproducible and inspectable.
    search_config
        Opaque snapshot of the search parameters used (e.g. ``top_n`` and
        ``search_method``), stored as JSONB.
    results
        The list of result hits returned for this execution, stored as JSONB.
    created_at
        Set by the database server on insert.
    """

    id: Optional[uuid.UUID] = None
    pipeline_id: uuid.UUID
    query_id: Optional[uuid.UUID] = None
    query_text: str = ""
    search_config: Dict = Field(default_factory=dict)
    results: Union[List[Dict], Dict] = Field(default_factory=list)
    created_at: Optional[datetime] = None
