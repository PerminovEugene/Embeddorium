"""Vector-DB search for the matcher API.

Unlike ``/compare`` (which scores the user's source texts against the user's
own candidate texts), ``/search`` treats each source text as a *query* against
a RAG collection already populated by the ingestion pipeline.

The caller selects a *pipeline run* (``runId``) rather than a raw collection +
model: the run records both the Qdrant collection it populated and the
embedding provider/model it was built with, so we read those straight off it.
That guarantees the query is embedded with the same model the collection was
indexed with (matching dimensions), with no chance of the user mismatching them.

The retrieval *behaviour* is chosen per request via a **staged pipeline
configuration** (``service/config.py``): retrieval -> fusion -> reranking ->
output. ``configuration`` may be the nested new shape or the legacy flat
``searchMethod``/``topK`` shape (migrated transparently). Each query is run
through the stages by ``service/execute.py``, which also captures a per-stage
snapshot so the Search Lab can compare how fusion/reranking reshape the ranking.

Queries arrive as **templates**. A request carries N query templates and M
variable groups, which this module expands into N×M executions, substituting
each group's values server-side (:func:`_expand_queries`). Rendering here rather
than in the browser is what makes a templated search a first-class record: the
execution row stores the template it came from, the group that filled it, and
the text that actually ran — instead of an opaque pre-rendered string whose
origin was lost before the server ever saw it.

This module is the thin orchestrator: it parses/validates the config, loads the
run, expands and renders the queries, prepares the shared dense inputs
(embedding model + Qdrant store), then executes each and persists its final
results plus stage snapshot.
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass

from fastapi import HTTPException
from qdrant_client import QdrantClient

from backend.plugins.provider_types.registry import resolve_embed_target
from backend.server.compare.embedder import get_embeddings
from backend.server.pipeline.runs import get_pipeline_run
from backend.server.search.service.config import (
    SearchConfigError,
    SearchPipelineConfig,
    parse_config,
)
from backend.server.search.service.execute import run_query_pipeline
from backend.server.search.service.hybrid import fuse_candidates, hybrid_retrieve
from backend.server.search.service.keyword import keyword_search
from backend.server.search.service.params import (
    DEFAULT_TOP_K,
    parse_reranker_top_k,
    parse_strategy,
    parse_top_k,
)
from backend.server.search.service.reranker import (
    RerankerSelection,
    RerankOutcome,
    rerank_results,
    resolve_reranker_selection,
)
from backend.server.search.service.rrf import RRF_K, reciprocal_rank_fusion
from backend.server.search.service.semantic import semantic_search
from backend.shared.models import (
    Search,
    SearchQuery,
    VariableGroup,
    default_group_name,
)
from backend.shared.models.template import TemplateError, render_template
from backend.shared.storage.sql.sql_store import SqlStore
from backend.shared.storage.vector.vector_store import VectorStore

__all__ = [
    "DEFAULT_TOP_K",
    "RRF_K",
    "RerankOutcome",
    "SearchPipelineConfig",
    "fuse_candidates",
    "get_embeddings",
    "get_pipeline_run",
    "hybrid_retrieve",
    "keyword_search",
    "parse_config",
    "parse_reranker_top_k",
    "parse_strategy",
    "parse_top_k",
    "reciprocal_rank_fusion",
    "rerank_results",
    "resolve_reranker_selection",
    "run_query_pipeline",
    "search_db",
    "semantic_search",
]


@dataclass(frozen=True)
class _Execution:
    """One query template paired with one variable group, ready to run.

    ``id`` is what the retrieval layer stamps onto every hit as ``source_id``
    and what the caller uses to attribute results, so it must be unique across
    the request: an input's own id when the search is untemplated, otherwise the
    input id plus the group's position.

    ``item`` keeps the original request item — the *template* and its
    query-identity flags — so persistence saves the reusable template rather
    than this particular rendering of it.
    """

    id: str
    item: object
    text: str
    group_id: uuid.UUID | None


def _save_group(store_sql: SqlStore, group) -> uuid.UUID | None:
    """Add an ad-hoc group to the library; return the id to attribute it to.

    Reuses an existing group with identical values instead of creating a
    near-duplicate, exactly as ``_resolve_query`` does for query text: a user who
    keeps re-running the same search should not end up with the same group ten
    times over.

    Best-effort, like every other piece of bookkeeping around a search: if the
    group cannot be saved the search still runs, it is simply recorded without a
    group reference.
    """
    values = list(group.values)
    try:
        existing = store_sql.variable_groups.find_by_values(values)
        if existing is not None:
            return existing.id
        name = (getattr(group, "name", None) or "").strip() or default_group_name(
            values
        )
        created = store_sql.variable_groups.create(
            VariableGroup(name=name, values=values)
        )
        return created.id
    except Exception:
        logging.exception("Failed to save an ad-hoc variable group")
        return None


def _resolve_group_values(
    store_sql: SqlStore, group, *, save_groups: bool = False
) -> tuple[list[str], uuid.UUID | None]:
    """The values to substitute, and the group id to attribute them to.

    A saved group is re-read from the database so the stored group is the single
    source of truth — a stale page cannot silently search with values the group
    no longer has. A group that has been deleted since the page loaded falls
    back to the values the request carried (recording no id, because there is no
    longer a group to point at) rather than failing the user's search, matching
    how ``_resolve_query`` tolerates a deleted query.

    An ad-hoc group flagged ``save_group`` is added to the library first — but
    only when ``save_groups`` says this run is being kept, so an unsaved trial
    run never writes to the library.
    """
    if group.id is None:
        values = list(group.values)
        if save_groups and getattr(group, "save_group", False):
            return values, _save_group(store_sql, group)
        return values, None

    saved = store_sql.variable_groups.get(group.id)
    if saved is not None:
        return list(saved.values), saved.id

    if not group.values:
        raise HTTPException(
            status_code=400,
            detail=f"Variable group {group.id} no longer exists.",
        )
    logging.warning(
        "Variable group %s no longer exists; using the values sent with the "
        "request and recording the execution without a group reference.",
        group.id,
    )
    return list(group.values), None


def _expand_queries(
    store_sql: SqlStore, source, *, save_groups: bool = False
) -> list[_Execution]:
    """Expand N query templates × M variable groups into concrete executions.

    With no variable groups each input runs once, as written — the placeholder
    syntax is opt-in and an untemplated query is unaffected.

    A template that asks for a position its group does not supply is a 400, not
    a query silently executed with a literal ``{{2}}`` still in it: that would
    search for the placeholder text and return confident, wrong results.

    ``save_groups`` passes down whether this run is being persisted, which is
    what licenses an ad-hoc group flagged ``saveGroup`` to be added to the
    library.
    """
    groups = list(getattr(source, "variable_groups", []) or [])
    if not groups:
        return [
            _Execution(id=item.id, item=item, text=item.text, group_id=None)
            for item in source.inputs
        ]

    resolved = [
        _resolve_group_values(store_sql, group, save_groups=save_groups)
        for group in groups
    ]

    executions: list[_Execution] = []
    for item in source.inputs:
        for index, (values, group_id) in enumerate(resolved):
            try:
                text = render_template(item.text, values)
            except TemplateError as exc:
                raise HTTPException(status_code=400, detail=str(exc))
            executions.append(
                _Execution(
                    id=f"{item.id}::{index}",
                    item=item,
                    text=text,
                    group_id=group_id,
                )
            )
    return executions


async def search_db(store_sql: SqlStore, qdrant: QdrantClient, request) -> dict:
    run_id = request.configuration.get("runId")
    if not run_id:
        raise HTTPException(status_code=400, detail="No pipeline run selected")

    try:
        cfg = parse_config(request.configuration)
    except SearchConfigError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    # Reranking is an independent stage now (any retrieval mode). Resolve and
    # hard-validate the provider up front so a bad selection is a 400 rather
    # than a mid-search failure; the model load/predict still degrades
    # gracefully at call time (see service/reranker.py).
    reranker_selection: RerankerSelection | None = None
    if cfg.reranking.enabled:
        try:
            reranker_selection = resolve_reranker_selection(
                store_sql, cfg.reranking.provider_id
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    run = get_pipeline_run(store_sql, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Unknown pipeline run")

    # A single Qdrant collection can hold vectors from several pipeline runs, so
    # every query is scoped to the selected run's id (written to each vector's
    # payload by embed_chunks; the BM25 half is scoped the same way).
    pipeline_id = str(run.id)
    dataset_name = run.dataset.get("name", "")

    # "Save run to Search Lab" — when off, the run is executed and returned but
    # nothing is persisted: not the execution, not the queries it ran, not the
    # ad-hoc variable groups that filled them. Defaults on (legacy behaviour).
    save_results = request.configuration.get("saveResults", True)

    # Templates × variable groups, rendered server-side. From here on every
    # "query" is one concrete execution carrying its own final text.
    queries = _expand_queries(store_sql, request.source, save_groups=save_results)
    if not queries:
        raise HTTPException(status_code=400, detail="No queries to run")

    # Only modes that read dense vectors need an embedding model, the Qdrant
    # collection and the query embeddings. The keyword-only path skips all of
    # that — it never touches Ollama or Qdrant.
    needs_dense = cfg.retrieval.mode in ("vector", "hybrid")
    store: VectorStore | None = None
    query_embeddings: list | None = None

    if needs_dense:
        # Provider, collection and embedding model all come from the run's saved
        # launch configuration — never from user input — so a query is always
        # embedded the same way the collection was.
        actor_cfg = run.actor_configs
        vector_store_cfg = actor_cfg.get("vector_store", {})
        provider_snap = actor_cfg.get("embed_chunks", {}).get("provider", {})

        collection = vector_store_cfg.get("collection", "")
        configured_type = provider_snap.get("provider_type", "")
        configured_model_type = provider_snap.get("model_type") or "embedding"
        provider_values = provider_snap.get("config") or provider_snap
        target = resolve_embed_target(
            configured_type, configured_model_type, provider_values
        )

        logging.info(
            "DB search: run=%s mode=%s collection=%s provider=%s model=%s "
            "pipeline=%s queries=%d result_limit=%d",
            run_id,
            cfg.retrieval.mode,
            collection,
            target.provider,
            target.model,
            pipeline_id,
            len(queries),
            cfg.output.result_limit,
        )

        query_embeddings = await get_embeddings(
            configured_type,
            configured_model_type,
            provider_values,
            [q.text for q in queries],
        )
        store = VectorStore(collection=collection, client=qdrant)
    else:
        logging.info(
            "DB search: run=%s mode=%s pipeline=%s queries=%d result_limit=%d",
            run_id,
            cfg.retrieval.mode,
            pipeline_id,
            len(queries),
            cfg.output.result_limit,
        )

    results: list[dict] = []
    stages_by_source: dict[str, dict] = {}
    # Persisted execution id per query, so the UI can send the user straight
    # from a just-run search into Inspect without hunting for it in history.
    search_ids: dict[str, str] = {}
    for index, query in enumerate(queries):
        embedding = query_embeddings[index] if query_embeddings is not None else None

        final, stages = await run_query_pipeline(
            cfg,
            store_sql=store_sql,
            store=store,
            query=query,
            embedding=embedding,
            pipeline_id=pipeline_id,
            dataset_name=dataset_name,
            reranker_selection=reranker_selection,
        )

        results.extend(final)
        stages_by_source[query.id] = stages
        if save_results:
            saved = _persist_search(store_sql, query, run.id, cfg, final, stages)
            if saved is not None and saved.id is not None:
                search_ids[query.id] = str(saved.id)

    return {
        "status": "success",
        "results": results,
        "stages": stages_by_source,
        "searchIds": search_ids,
        # What each execution actually ran, keyed by the same id the hits carry
        # in ``source_id``. The caller reads the rendered text and the group
        # from here instead of reconstructing them by parsing the composite id.
        "executions": [
            {
                "id": execution.id,
                "sourceId": execution.item.id,
                "variableGroupId": (
                    str(execution.group_id) if execution.group_id else None
                ),
                "renderedText": execution.text,
            }
            for execution in queries
        ],
    }


def _resolve_query(store_sql: SqlStore, query) -> SearchQuery | None:
    """Resolve the request's query item to the ``SearchQuery`` row to reference.

    What is stored is the item's **template** — the text with its placeholders
    intact — never one of its renderings. That is what makes a templated query
    reusable: saving "1 {{0}} {{1}}" once lets it be re-run against any variable
    group, whereas saving "1 a b" would pin it to a single substitution and
    litter the picker with one entry per group.

    Three paths, matching the three ways a user can search (see ``TextItem``):

    1. ``queryId`` given — execute that existing saved query.
    2. ``saveQuery`` true — create a saved query inline, reusing an existing
       saved one with identical text so repeatedly saving the same question does
       not litter the picker with duplicates.
    3. neither — record an unsaved row. History keeps working exactly as it did
       before Search Queries existed, without polluting the saved library.

    Returns ``None`` only if persistence fails; the caller still records the
    execution, because a search's history must not depend on query bookkeeping.
    """
    query_id = getattr(query, "query_id", None)
    if query_id is not None:
        existing = store_sql.search_queries.get(query_id)
        if existing is not None:
            return existing
        # A query deleted between page load and search: fall through and record
        # the execution as ad-hoc rather than failing the user's search.

    if getattr(query, "save_query", False):
        existing = store_sql.search_queries.find_saved_by_text(query.text)
        if existing is not None:
            return existing
        return store_sql.search_queries.create(
            SearchQuery(
                text=query.text,
                label=getattr(query, "query_label", None),
                is_saved=True,
            )
        )

    return store_sql.search_queries.create(SearchQuery(text=query.text, is_saved=False))


def _persist_search(
    store_sql: SqlStore,
    execution: _Execution,
    pipeline_id,
    cfg: SearchPipelineConfig,
    final_results: list[dict],
    stages: dict,
) -> Search | None:
    """Save one execution: the template it ran, the group that filled it, the
    text that resulted, the effective config, the final results and the stage
    snapshot. Returns the saved row (or ``None`` when persistence failed) so the
    caller can hand its id to the UI.

    The three identity fields are deliberately distinct. ``query_id`` points at
    the reusable *template*; ``variable_group_id`` at the values; and
    ``rendered_text`` is the immutable snapshot of what was actually asked, so
    editing or deleting either the query or the group later cannot rewrite this
    execution's history.

    ``search_config`` stores the effective stage-based config. ``stages`` stores
    the per-retriever/fused/reranked/final rankings the Search Lab compares.

    Best-effort: a persistence failure must never break search for the user.
    """
    try:
        search_query = _resolve_query(store_sql, execution.item)
        return store_sql.searches.create(
            Search(
                pipeline_id=pipeline_id,
                query_id=search_query.id if search_query else None,
                variable_group_id=execution.group_id,
                rendered_text=execution.text,
                search_config=cfg,
                results=final_results,
                stages=stages,
            )
        )
    except Exception:
        logging.exception(
            "Failed to persist search query/results for pipeline=%s", pipeline_id
        )
        return None
