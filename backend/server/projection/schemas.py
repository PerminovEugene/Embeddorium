"""Pydantic models for the ``/projection`` endpoints."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class _CamelModel(BaseModel):
    """Base for API schemas: camelCase on the wire, snake_case in Python."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


# How much of the collection is laid out around the query and its hits. Each
# scope answers a different question, which is why the view switches between
# them rather than picking one:
#   dataset   - "where does this query land in the corpus as a whole?"
#   documents - "how do the hits sit among their own documents' other chunks?"
#   results   - "how do the query and its hits relate to each other?"
ProjectionScope = Literal["dataset", "documents", "results"]


class ProjectionQuery(_CamelModel):
    """One query text to place in the same space as the chunk vectors."""

    id: str
    text: str


class ProjectionRequest(_CamelModel):
    run_id: str
    scope: ProjectionScope = "results"
    algorithm: str = "pca"
    dimensions: Literal[2, 3] = 2
    queries: list[ProjectionQuery] = Field(default_factory=list)
    # Chunks to mark as results. Always fetched by id and always included, even
    # when a capped background scroll would not have reached them.
    chunk_ids: list[str] = Field(default_factory=list)
    # Documents to draw background chunks from when scope is "documents".
    document_ids: list[str] = Field(default_factory=list)
    # Ceiling on background points. The layout, not the transfer, is the cost
    # here: t-SNE/UMAP are superlinear, and a plot of 20k dots reads as fog.
    background_limit: int = Field(default=1500, ge=0, le=10000)
    params: dict = Field(default_factory=dict)


class ProjectionPoint(_CamelModel):
    """One laid-out vector.

    ``kind`` drives the whole visual encoding — the query is the anchor, results
    are what retrieval chose, and context is the surrounding population that
    makes those two readable.
    """

    id: str
    kind: Literal["query", "result", "context"]
    x: float
    y: float
    z: float = 0.0
    chunk_id: str | None = None
    document_id: str | None = None
    # Human-readable name of the owning document (its source URL). Carried on
    # the point because the plot colours and legends by document, and a raw
    # UUID in a legend tells the reader nothing about which page it is.
    document_label: str | None = None
    chunk_index: int | None = None
    # Rank of this chunk in the search's final results (0 = best), when it is one.
    rank: int | None = None
    score: float | None = None
    # Short text preview for the tooltip; the full chunk text stays in the
    # results table rather than being duplicated into every point.
    label: str = ""


class ProjectionMeta(_CamelModel):
    total: int
    results: int
    context: int
    # Points available for the scope before the background cap was applied.
    available: int
    truncated: bool
    duration_ms: float
    # Algorithm-specific extras (PCA explained variance, effective perplexity…).
    algorithm_meta: dict = Field(default_factory=dict)


class ProjectionResponse(_CamelModel):
    algorithm: str
    dimensions: int
    scope: ProjectionScope
    points: list[ProjectionPoint]
    meta: ProjectionMeta


class AlgorithmParamOut(_CamelModel):
    name: str
    label: str
    default: float
    minimum: float
    maximum: float
    step: float
    description: str


class AlgorithmOut(_CamelModel):
    id: str
    label: str
    description: str
    available: bool
    # Why it cannot be used, when it cannot — shown as the disabled reason.
    unavailable_reason: str | None = None
    min_points: int
    # Ceiling on the point set, for the algorithms that have one; null when the
    # only limit is patience.
    max_points: int | None = None
    # How the plot should label its axes ("PC1" vs "Dim 1") and whether tick
    # values on them mean anything. See ``reducers.Reducer``.
    axis_prefix: str
    metric_axes: bool
    # Whether the UI may re-run this on every settings change, or must wait for
    # an explicit Run. A server fact: it depends on the algorithm's complexity,
    # not on anything the client knows.
    auto_run: bool
    params: list[AlgorithmParamOut]
