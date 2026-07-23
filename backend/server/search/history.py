"""Read API over persisted search *executions* (search history).

Every ``/search`` launch is saved to Postgres by ``_persist_search`` (one
``searches`` row per query execution, referencing the ``search_queries`` row it
ran). This module exposes that history so the UI's search-comparison page can
list past executions and load the stored results of the ones the user selects.

History deliberately distinguishes the two concepts:

* **Search Query** — the reusable information need (``query_id``/``query_label``).
  Comparison lines executions up by this identity rather than by equal text.
* **Search execution** — this row. Its ``query_text`` is an immutable snapshot of
  what was actually asked, so an execution stays inspectable and truthful even
  after its query is edited or deleted.

Reading the snapshot rather than joining the query text is the point: joining
would make a rename retroactively rewrite history.
"""

from __future__ import annotations

import uuid

from backend.server.search.schemas import SearchDetailOut, SearchSummaryOut
from backend.shared.models import PipelineRun, Search, SearchQuery
from backend.shared.storage.sql.sql_store import SqlStore


def list_searches(store: SqlStore, limit: int = 100) -> list[SearchSummaryOut]:
    """Return persisted executions, newest first, with run/query info joined in."""
    searches = store.searches.list_recent(limit=limit)
    runs: dict[uuid.UUID, PipelineRun | None] = {}

    # Only the *label* is joined from the live query (it is presentational and
    # should follow a rename); the text always comes from the execution's own
    # snapshot. Batched to avoid a query per row.
    query_ids = [s.query_id for s in searches if s.query_id]
    labels = _labels_for(store, query_ids)

    summaries: list[SearchSummaryOut] = []
    for search in searches:
        if search.pipeline_id not in runs:
            runs[search.pipeline_id] = store.pipeline_runs.get(search.pipeline_id)
        summaries.append(
            _summarize(
                search,
                runs[search.pipeline_id],
                labels.get(search.query_id) if search.query_id else None,
            )
        )
    return summaries


def get_search(store: SqlStore, search_id: uuid.UUID) -> SearchDetailOut | None:
    """Load one persisted execution with its stored results, or ``None``."""
    search = store.searches.get(search_id)
    if search is None:
        return None
    run = store.pipeline_runs.get(search.pipeline_id)
    label = None
    if search.query_id:
        label = _labels_for(store, [search.query_id]).get(search.query_id)
    summary = _summarize(search, run, label)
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


def _summarize(
    search: Search, run: PipelineRun | None, query_label: str | None
) -> SearchSummaryOut:
    top_k = search.search_config.get("top_n")
    return SearchSummaryOut(
        id=search.id,
        pipeline_id=search.pipeline_id,
        run_name=(run.name if run else None) or "",
        dataset_name=run.dataset.get("name", "") if run else "",
        query_id=search.query_id,
        query_label=query_label,
        input_text=search.query_text,
        top_k=top_k if isinstance(top_k, int) else None,
        search_method=str(search.search_config.get("search_method", "")),
        result_count=len(_results_list(search)),
        created_at=search.created_at,
    )


def _results_list(search: Search) -> list[dict]:
    """The stored hits as a list (the JSONB column also admits a dict)."""
    return search.results if isinstance(search.results, list) else []
