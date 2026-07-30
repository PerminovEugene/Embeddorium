"""Pydantic models for the ``/search`` and ``/searches`` endpoints."""

import uuid
from datetime import datetime
from typing import List

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel


class TextItem(BaseModel):
    """One query in a search request.

    ``text`` is the query **template**: it may carry positional placeholders
    (``{{0}}``, ``{{1}}``, …) that the request's variable groups fill in
    server-side. Callers send the template, never a pre-rendered string — that
    is what lets a templated query be saved and its executions be attributed to
    the group that produced them.

    The query-identity fields let the caller decide how this text relates to the
    reusable Search Query domain:

    * ``query_id`` set  - execute an existing Search Query. The resulting
      execution references it, so Search Comparison and Evaluation can line up
      executions by query *identity* rather than by string equality.
    * ``save_query`` true - create (or reuse) a saved Search Query for this text
      inline, without making the user leave the search page. Like
      ``VariableGroupRef.save_group``, this only happens when the run is being
      persisted (``configuration.saveResults``).
    * neither - an ad-hoc search. The text is still recorded as an unsaved query
      row so history keeps working exactly as before, but it does not clutter
      the saved-query picker.
    """

    id: str
    text: str
    query_id: uuid.UUID | None = Field(default=None, alias="queryId")
    save_query: bool = Field(default=False, alias="saveQuery")
    query_label: str | None = Field(default=None, alias="queryLabel")

    model_config = ConfigDict(populate_by_name=True)


class VariableGroupRef(BaseModel):
    """A set of values to substitute into the request's query templates.

    Either form is accepted, and they mean different things for history:

    * ``id`` given - a saved group. Its values are read from the database, not
      from the request, so the stored group stays the single source of truth
      even if a stale page sends outdated values. The execution records the id,
      making "template X under group A vs group B" answerable later.
    * ``values`` only - an ad-hoc group the user has not saved. It renders
      identically, but the execution records no group id, because there is no
      durable group to point at. ``rendered_text`` still captures what ran.
    * ``values`` plus ``save_group`` - an ad-hoc group to add to the library as
      part of saving this run, so the execution *can* be attributed to a durable
      group. An existing group with identical values is reused rather than
      duplicated, and ``name`` is optional: without one the group is named after
      its values. Honoured only when the run itself is being saved
      (``configuration.saveResults``) — a run nobody keeps leaves no trace.
    """

    id: uuid.UUID | None = None
    values: List[str] = Field(default_factory=list)
    save_group: bool = Field(default=False, alias="saveGroup")
    name: str | None = None

    model_config = ConfigDict(populate_by_name=True)


class TextGroup(BaseModel):
    """The queries to run, plus the variable groups to expand them with.

    Groups apply to *every* input in the group, so N templates and M variable
    groups produce N×M executions. An empty ``variable_groups`` runs each input
    once, as-is.
    """

    inputs: List[TextItem]
    variable_groups: List[VariableGroupRef] = Field(
        default_factory=list, alias="variableGroups"
    )

    model_config = ConfigDict(populate_by_name=True)


class SearchRequest(BaseModel):
    # configuration carries: runId (the pipeline run to search — its saved
    # config supplies the Qdrant collection and the embedding provider/model),
    # topK (how many results to return per query; defaults server-side when
    # omitted), and searchMethod — the retrieval strategy: "semantic" (dense
    # vectors, the
    # default and legacy behaviour; "embedding" is accepted as an alias),
    # "keyword" (BM25 sparse), or "hybrid" (dense + BM25 fused via Reciprocal
    # Rank Fusion). Absent falls back to "semantic".
    #
    # Optional cross-encoder reranking (hybrid only):
    #   useReranking (bool) — when true, the fused RRF pool is re-scored by a
    #     cross-encoder and cut to rerankerTopK. Ignored for non-hybrid methods.
    #   rerankerProviderId (uuid str) — a configured provider whose modelType is
    #     "cross-encoder"; required when useReranking is true.
    #   rerankerTopK (positive int) — how many reranked results to keep;
    #     required when useReranking is true (no server-side default).
    configuration: dict
    source: TextGroup


class _CamelModel(BaseModel):
    """Base for API schemas: camelCase on the wire, snake_case in Python."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class SearchSummaryOut(_CamelModel):
    """One persisted search launch, without its result hits.

    ``run_name``/``dataset_name`` are joined in from the pipeline run the
    search was executed against; the comparison UI uses them (together with
    ``rendered_text``) to decide which searches are comparable — only searches
    over the same dataset with the same executed text line up meaningfully.
    """

    id: uuid.UUID
    pipeline_id: uuid.UUID
    run_name: str
    dataset_name: str
    # The reusable Search Query this execution used, when it still exists.
    # ``None`` once that query has been deleted — the execution stays fully
    # inspectable via ``rendered_text`` below.
    query_id: uuid.UUID | None = None
    query_label: str | None = None
    # The variable group whose values were substituted in, when the query was a
    # template filled from a *saved* group. ``None`` for an untemplated query,
    # an unsaved ad-hoc group, or a group deleted since.
    variable_group_id: uuid.UUID | None = None
    variable_group_name: str | None = None
    # The text **as executed** (the immutable snapshot on the execution row):
    # the template with its variables already substituted, not the query's
    # current text. Editing a query or a group never rewrites this.
    rendered_text: str
    # Derived from the stored stage config, never read from a mirrored flat key.
    top_k: int | None = None
    search_method: str = ""
    # The full stage-based configuration this execution ran with, in the same
    # nested shape ``/search`` accepts. Present so a client can *adopt* a past
    # search's settings verbatim — the Evaluation runs page starts a benchmark
    # from a search already tuned in the Search Lab instead of asking the user
    # to rebuild it from the two summary fields above, which cannot express
    # fusion, reranking or per-retriever candidate limits.
    search_config: dict = Field(default_factory=dict)
    result_count: int
    created_at: datetime | None = None


class SearchDetailOut(SearchSummaryOut):
    """A persisted search including its stored result hits and stage snapshot.

    ``results`` is the JSONB list saved by ``_persist_search`` — the *final*
    hits, in returned order (sorted by score at search time), so a hit's list
    index is its rank.

    ``stages`` is the per-stage snapshot (per-retriever candidates, fused pool,
    reranked pool, final results, plus timing). Empty ``{}`` for legacy rows
    saved before staged search existed — the Search Lab falls back to
    ``results`` (final stage only) for those.
    """

    results: list[dict]
    stages: dict = {}
