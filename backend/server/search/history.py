"""Read API over persisted search *executions* (search history).

Every ``/search`` launch is saved to Postgres by ``_persist_search`` (one
``searches`` row per query execution, referencing the ``search_queries`` row it
ran). This module exposes that history so the UI's search-comparison page can
list past executions and load the stored results of the ones the user selects.

History deliberately distinguishes the two concepts:

* **Search Query** — the reusable information need (``query_id``/``query_label``),
  possibly a template. Comparison lines executions up by this identity rather
  than by equal text.
* **Variable group** — the values substituted into that template
  (``variable_group_id``/``variable_group_name``), when one was used.
* **Search execution** — this row. Its ``rendered_text`` is an immutable snapshot
  of what was actually asked *after* substitution, so an execution stays
  inspectable and truthful even after its query or group is edited or deleted.

Reading the snapshot rather than re-rendering the query is the point:
re-rendering would make a rename — or an edited variable group — retroactively
rewrite history. Only presentational names (``query_label``,
``variable_group_name``) are joined live, precisely because they *should* follow
a rename.
"""

from __future__ import annotations

import uuid

from backend.server.common import Page, PageParams
from backend.server.search.schemas import SearchDetailOut, SearchSummaryOut
from backend.shared.models import PipelineRun, Search, SearchQuery, VariableGroup
from backend.shared.storage.sql.sql_store import SqlStore


def list_searches(store: SqlStore, params: PageParams) -> Page[SearchSummaryOut]:
    """One page of persisted executions, with run/query info joined in."""
    searches, total = store.searches.page(
        limit=params.limit,
        offset=params.offset,
        q=params.q,
        sort=params.sort,
        descending=params.descending,
    )
    runs: dict[uuid.UUID, PipelineRun | None] = {}

    # Only the *label* is joined from the live query (it is presentational and
    # should follow a rename); the text always comes from the execution's own
    # snapshot. Batched to avoid a query per row.
    query_ids = [s.query_id for s in searches if s.query_id]
    labels = _labels_for(store, query_ids)
    group_ids = [s.variable_group_id for s in searches if s.variable_group_id]
    group_names = _group_names_for(store, group_ids)

    summaries: list[SearchSummaryOut] = []
    for search in searches:
        if search.pipeline_id not in runs:
            runs[search.pipeline_id] = store.pipeline_runs.get(search.pipeline_id)
        summaries.append(
            _summarize(
                search,
                runs[search.pipeline_id],
                labels.get(search.query_id) if search.query_id else None,
                (
                    group_names.get(search.variable_group_id)
                    if search.variable_group_id
                    else None
                ),
            )
        )
    return Page.of(summaries, total, params)


def get_search(store: SqlStore, search_id: uuid.UUID) -> SearchDetailOut | None:
    """Load one persisted execution with its stored results, or ``None``."""
    search = store.searches.get(search_id)
    if search is None:
        return None
    run = store.pipeline_runs.get(search.pipeline_id)
    label = None
    if search.query_id:
        label = _labels_for(store, [search.query_id]).get(search.query_id)
    group_name = None
    if search.variable_group_id:
        group_name = _group_names_for(store, [search.variable_group_id]).get(
            search.variable_group_id
        )
    summary = _summarize(search, run, label, group_name)
    return SearchDetailOut(
        **summary.model_dump(by_alias=False),
        results=_results_list(search),
        stages=dict(search.stages or {}),
    )


def _labels_for(
    store: SqlStore, query_ids: list[uuid.UUID]
) -> dict[uuid.UUID, str | None]:
    """Current labels for the given queries; missing ids simply do not appear
    (the query was deleted, which history tolerates by design)."""
    if not query_ids:
        return {}
    queries: list[SearchQuery] = store.search_queries.get_many(list(set(query_ids)))
    return {q.id: q.label for q in queries if q.id}


def _group_names_for(
    store: SqlStore, group_ids: list[uuid.UUID]
) -> dict[uuid.UUID, str | None]:
    """Current names for the given variable groups; missing ids simply do not
    appear (the group was deleted, which history tolerates by design)."""
    if not group_ids:
        return {}
    groups: list[VariableGroup] = store.variable_groups.get_many(list(set(group_ids)))
    return {g.id: g.name for g in groups if g.id}


def _summarize(
    search: Search,
    run: PipelineRun | None,
    query_label: str | None,
    variable_group_name: str | None = None,
) -> SearchSummaryOut:
    # top_k/search_method are derived from the stored stage config rather than
    # read out of flat mirror keys, so a summary can never disagree with the
    # pipeline it describes.
    cfg = search.search_config
    return SearchSummaryOut(
        id=search.id,
        pipeline_id=search.pipeline_id,
        run_name=(run.name if run else None) or "",
        dataset_name=run.dataset.get("name", "") if run else "",
        query_id=search.query_id,
        query_label=query_label,
        variable_group_id=search.variable_group_id,
        variable_group_name=variable_group_name,
        rendered_text=search.rendered_text,
        top_k=cfg.top_k,
        search_method=cfg.search_method,
        # Serialized under its wire aliases so the value round-trips straight
        # back into a /search or evaluation-run request without translation.
        search_config=cfg.model_dump(by_alias=True),
        result_count=len(_results_list(search)),
        created_at=search.created_at,
    )


def _results_list(search: Search) -> list[dict]:
    """The stored hits as a list (the JSONB column also admits a dict)."""
    return search.results if isinstance(search.results, list) else []
