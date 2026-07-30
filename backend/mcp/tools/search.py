"""Search tools — the ``Search`` page (Search Lab) of the UI, as MCP tools.

Retrieval is a **staged pipeline**: retrieval -> fusion -> reranking -> output.
Each stage has its own candidate count, so it is always clear which limit governs
which step:

* **retrieval** — ``vector`` (dense embeddings), ``keyword`` (BM25), or
  ``hybrid`` (both). Each retriever contributes ``candidate_limit`` candidates.
  These are *candidates*, never the final result count.
* **fusion** (hybrid only) — merges the two incomparable rankings into one pool
  of at most ``fusion_candidates``. RRF fuses by rank position; the other
  strategies work on normalised scores.
* **reranking** (optional) — a cross-encoder re-scores each ``(query, chunk)``
  pair jointly, which can sharpen the top of the list at the cost of one model
  forward pass per candidate.
* **output** — how many results the whole operation returns.

Limits must narrow down the pipeline: the final result count cannot exceed the
candidates entering the last stage, and for hybrid the fusion pool cannot exceed
the two retrievers combined. The server rejects a config that widens instead.

A search is scoped to a **pipeline**, not to a raw collection: the pipeline
records both the Qdrant collection it filled and the embedding provider it used,
so the query is always embedded with the model the index was built with.
"""

from __future__ import annotations

from typing import Any

from backend.mcp.app import mcp
from backend.mcp.client import SEARCH_TIMEOUT, request

# Hits carry the full chunk text, which is easily thousands of characters per
# result. Trim by default so a wide search cannot flood an agent's context; the
# caller can raise or disable it.
DEFAULT_MAX_CHUNK_CHARS = 1200


def _trim(text: str | None, limit: int) -> str | None:
    if text is None or limit <= 0 or len(text) <= limit:
        return text
    return f"{text[:limit]}…"


def _hit(raw: dict[str, Any], max_chunk_chars: int) -> dict[str, Any]:
    """One search hit, reduced to the fields a consumer of RAG output needs."""
    return {
        "score": raw.get("score"),
        "chunk_text": _trim(raw.get("chunkText"), max_chunk_chars),
        "source_url": raw.get("sourceUrl"),
        "document_id": raw.get("documentId"),
        "chunk_id": raw.get("chunkId"),
        "chunk_index": raw.get("chunkIndex"),
    }


def _retrieval_block(mode: str, vector_candidates: int, keyword_candidates: int) -> dict:
    block: dict[str, Any] = {"mode": mode}
    if mode in ("vector", "hybrid"):
        block["vector"] = {"candidateLimit": vector_candidates}
    if mode in ("keyword", "hybrid"):
        block["keyword"] = {"candidateLimit": keyword_candidates}
    return block


def _fusion_parameters(
    strategy: str,
    rank_constant: int,
    vector_weight: float,
    keyword_weight: float,
    normalization: str,
) -> dict[str, Any]:
    if strategy == "rrf":
        return {"rankConstant": rank_constant}
    if strategy == "weighted":
        return {
            "vectorWeight": vector_weight,
            "keywordWeight": keyword_weight,
            "normalization": normalization,
        }
    # dbsf / union take no parameters.
    return {}


def _inputs(
    queries: list[str] | None,
    query_ids: list[str] | None,
    save_queries: bool,
) -> list[dict[str, Any]]:
    """Build the request's query items from ad-hoc texts and/or saved query ids.

    A saved query is sent with both its id and its stored template text: the id
    is what attributes the execution to that reusable query, and the text is what
    actually runs.
    """
    items: list[dict[str, Any]] = []
    for index, text in enumerate(queries or []):
        items.append({"id": f"q{index}", "text": text, "saveQuery": save_queries})
    for index, query_id in enumerate(query_ids or []):
        saved = request("GET", f"/search-queries/{query_id}")
        items.append({"id": f"saved{index}", "text": saved["text"], "queryId": str(saved["id"])})
    if not items:
        raise ValueError("Pass at least one entry in `queries` or `query_ids`.")
    return items


@mcp.tool()
def search(
    pipeline_id: str,
    queries: list[str] | None = None,
    query_ids: list[str] | None = None,
    variable_group_ids: list[str] | None = None,
    mode: str = "vector",
    result_limit: int = 10,
    vector_candidates: int = 50,
    keyword_candidates: int = 50,
    fusion_strategy: str = "rrf",
    fusion_candidates: int = 30,
    rank_constant: int = 60,
    vector_weight: float = 0.5,
    keyword_weight: float = 0.5,
    normalization: str = "minmax",
    reranker_provider_id: str | None = None,
    save_queries: bool = False,
    save_results: bool = True,
    max_chunk_chars: int = DEFAULT_MAX_CHUNK_CHARS,
) -> dict[str, Any]:
    """Retrieve the most relevant chunks from an indexed pipeline. The RAG query.

    The pipeline should have finished indexing (``get_pipeline_status`` reads
    ``completed``); searching earlier returns whatever is indexed so far rather
    than an error.

    Every query is a **template**. Combined with ``variable_group_ids`` this runs
    N templates x M groups executions and returns each separately, so one call
    can compare the same question across several substitution sets.

    Args:
        pipeline_id: The indexed pipeline to search.
        queries: Ad-hoc query templates. Each is recorded in history; set
            ``save_queries`` behaviour via :func:`create_search_query` instead if
            you want them in the reusable library.
        query_ids: Ids of saved queries to execute. Their stored template text is
            used and the execution is attributed to them.
        variable_group_ids: Saved groups whose values fill ``{{0}}``, ``{{1}}``,
            … in every template. Values are re-read server-side. Omit to run each
            template exactly as written.
        mode: ``"vector"`` (dense, default), ``"keyword"`` (BM25), or
            ``"hybrid"`` (both, fused).
        result_limit: How many results the whole operation returns. Must not
            exceed the candidates entering the final stage.
        vector_candidates: Dense candidates retrieved before fusion. Used by
            ``vector`` and ``hybrid``.
        keyword_candidates: BM25 candidates retrieved before fusion. Used by
            ``keyword`` and ``hybrid``.
        fusion_strategy: Hybrid only — ``"rrf"`` (rank-based, robust default),
            ``"dbsf"`` (z-scored scores summed), ``"weighted"`` (normalised
            scores combined by weight), or ``"union"`` (dedup only, for when a
            reranker sets the final order).
        fusion_candidates: Hybrid only — size of the fused pool. Cannot exceed
            ``vector_candidates + keyword_candidates``.
        rank_constant: RRF only — dampens the contribution of lower ranks.
        vector_weight: Weighted fusion only — renormalised to sum to 1 with
            ``keyword_weight``.
        keyword_weight: Weighted fusion only.
        normalization: Weighted fusion only — ``"minmax"`` or ``"zscore"``.
        reranker_provider_id: Enables reranking with this ``cross-encoder``
            provider (see ``list_providers("cross-encoder")``). A provider of any
            other model type is rejected up front. Note that a *runtime* failure
            (the rerank endpoint unreachable or erroring) degrades gracefully:
            the server logs it and returns the un-reranked ordering rather than
            failing the search, so identical-looking results can mean the
            reranker did not actually run.
        save_queries: Also add each ad-hoc ``queries`` template to the reusable
            saved-query library (an identical saved query is reused, not
            duplicated). Default false — ad-hoc searches stay out of the picker.
            Requires ``save_results``: a run that is not kept saves nothing.
        save_results: Persist the execution to Search history for later
            inspection and comparison. Default true.
        max_chunk_chars: Truncate each hit's text to this many characters.
            0 returns it whole.

    Returns:
        ``{pipeline_id, mode, executions: [...]}``. Each execution is
        ``{id, rendered_text, variable_group_id, search_id, hit_count,
        stage_counts, latency_ms, hits}``, where ``rendered_text`` is what
        actually ran after substitution and ``hits`` are ordered best-first (a
        hit's index is its rank). ``stage_counts`` shows how many candidates each
        stage produced, and ``search_id`` is the saved execution's id for
        :func:`get_search`.
    """
    configuration: dict[str, Any] = {
        "runId": pipeline_id,
        "retrieval": _retrieval_block(mode, vector_candidates, keyword_candidates),
        "output": {"resultLimit": result_limit},
        "saveResults": save_results,
    }
    if mode == "hybrid":
        configuration["fusion"] = {
            "strategy": fusion_strategy,
            "candidateLimit": fusion_candidates,
            "parameters": _fusion_parameters(
                fusion_strategy,
                rank_constant,
                vector_weight,
                keyword_weight,
                normalization,
            ),
        }
    if reranker_provider_id:
        configuration["reranking"] = {
            "enabled": True,
            "providerId": reranker_provider_id,
        }

    source: dict[str, Any] = {"inputs": _inputs(queries, query_ids, save_queries)}
    if variable_group_ids:
        source["variableGroups"] = [{"id": gid} for gid in variable_group_ids]

    response = request(
        "POST",
        "/search",
        json={"configuration": configuration, "source": source},
        timeout=SEARCH_TIMEOUT,
    )

    # Hits arrive as one flat list stamped with the execution that produced them;
    # regrouping here is what makes an N x M search readable.
    by_execution: dict[str, list[dict[str, Any]]] = {}
    for raw in response.get("results", []):
        by_execution.setdefault(str(raw.get("source_id")), []).append(_hit(raw, max_chunk_chars))

    stages = response.get("stages", {}) or {}
    search_ids = response.get("searchIds", {}) or {}
    executions = []
    for execution in response.get("executions", []):
        execution_id = str(execution["id"])
        meta = (stages.get(execution_id, {}) or {}).get("meta", {}) or {}
        hits = by_execution.get(execution_id, [])
        executions.append(
            {
                "id": execution_id,
                "rendered_text": execution.get("renderedText"),
                "variable_group_id": execution.get("variableGroupId"),
                "search_id": search_ids.get(execution_id),
                "hit_count": len(hits),
                "stage_counts": meta.get("counts", {}),
                "latency_ms": meta.get("latencyMs", {}),
                "hits": hits,
            }
        )

    return {"pipeline_id": pipeline_id, "mode": mode, "executions": executions}


@mcp.tool()
def list_searches(limit: int = 25) -> list[dict[str, Any]]:
    """List past search executions, newest first, without their hits.

    Each entry is ``{id, pipelineId, runName, datasetName, renderedText,
    queryId, queryLabel, variableGroupId, variableGroupName, topK, searchMethod,
    resultCount, createdAt}``. ``renderedText`` is the immutable snapshot of what
    ran — editing the query or the group afterwards never rewrites it.
    """
    page = request("GET", "/searches", params={"limit": max(1, limit)})
    return page.get("items", [])


@mcp.tool()
def get_search(search_id: str, max_chunk_chars: int = DEFAULT_MAX_CHUNK_CHARS) -> dict[str, Any]:
    """Load one saved execution with its stored results and per-stage snapshot.

    The stage snapshot is what makes a search inspectable after the fact: it
    records each retriever's own ranking, the fused pool, the reranked pool and
    the final results, so you can see exactly how fusion and reranking reshaped
    the ordering rather than only what came out the end.

    Returns:
        The execution's metadata plus ``hits`` (the final results) and
        ``stage_counts`` — how many candidates each stage produced.
    """
    detail = request("GET", f"/searches/{search_id}")
    stages = detail.get("stages", {}) or {}
    meta = stages.get("meta", {}) or {}
    return {
        "id": str(detail["id"]),
        "pipeline_id": str(detail["pipelineId"]),
        "run_name": detail.get("runName"),
        "dataset_name": detail.get("datasetName"),
        "rendered_text": detail.get("renderedText"),
        "query_id": detail.get("queryId"),
        "variable_group_id": detail.get("variableGroupId"),
        "variable_group_name": detail.get("variableGroupName"),
        "search_method": detail.get("searchMethod"),
        "top_k": detail.get("topK"),
        "created_at": detail.get("createdAt"),
        "stage_counts": meta.get("counts", {}),
        "latency_ms": meta.get("latencyMs", {}),
        "hits": [_hit(raw, max_chunk_chars) for raw in detail.get("results", [])],
    }
