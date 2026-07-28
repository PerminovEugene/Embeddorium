"""Pipeline tools — the ``Indexing`` page of the UI, as MCP tools.

A pipeline (a ``pipeline_run`` row on the API) is one indexing configuration
bound to one dataset: how documents are chunked, which embedding provider turns
them into vectors, and which Qdrant collection receives them. It carries **only**
indexing concerns — fetching, parsing and crawling belong to the Dataset's
preparation config.

Creating and launching are separate calls, so a failed run can be relaunched
without rebuilding its configuration. Creation probes the embedding provider for
its vector dimension (the collection name embeds it, so two models never collide
in one collection), which means an unreachable provider fails here rather than
silently later.

A pipeline may only launch against a dataset that is already prepared; see
``backend/mcp/tools/datasets.py``.
"""

from __future__ import annotations

from typing import Any

from backend.mcp.app import mcp
from backend.mcp.client import collect, request


def _provider_of(run: dict[str, Any]) -> dict[str, Any]:
    """The embedding-provider snapshot stored inside the run's actor configs."""
    return (run.get("actorConfigs", {}).get("embed_chunks", {}) or {}).get("provider", {}) or {}


def _summarize(run: dict[str, Any]) -> dict[str, Any]:
    """Flatten a run into the fields an agent actually chooses between."""
    configs = run.get("actorConfigs", {}) or {}
    provider = _provider_of(run)
    vector_store = configs.get("vector_store", {}) or {}
    dataset = run.get("dataset", {}) or {}
    return {
        "pipeline_id": str(run["id"]),
        "name": run.get("name"),
        "status": run.get("status"),
        "dataset_id": dataset.get("id"),
        "dataset_name": dataset.get("name"),
        "chunker": (configs.get("chunk_document", {}) or {}).get("chunker"),
        "embedding_provider_id": provider.get("id"),
        "embedding_model": (provider.get("config") or {}).get("model_name"),
        "collection": vector_store.get("collection"),
        "similarity": vector_store.get("similarity"),
        "dimension": run.get("dimension"),
        "created_at": run.get("createdAt"),
    }


@mcp.tool()
def list_chunkers() -> list[dict[str, Any]]:
    """List the chunking strategies a pipeline can be built with.

    Each entry carries the chunker's ``name`` (what to pass as ``chunker``) and
    its declared ``fields`` — the settings keys accepted in ``chunker_settings``,
    with their types and defaults. Field keys are the chunker's own snake_case
    keys and are stored verbatim.
    """
    return request("GET", "/chunkers") or []


@mcp.tool()
def list_pipelines() -> list[dict[str, Any]]:
    """List every pipeline, newest first, flattened to its key configuration.

    Returns ``{pipeline_id, name, status, dataset_id, dataset_name, chunker,
    embedding_provider_id, embedding_model, collection, similarity, dimension,
    created_at}``. ``status`` is ``pending`` | ``running`` | ``completed`` |
    ``failed``. Pass ``pipeline_id`` to :func:`~backend.mcp.tools.search.search`.
    """
    return [_summarize(run) for run in collect("/pipeline-runs")]


@mcp.tool()
def create_pipeline(
    name: str,
    dataset_id: str,
    embedding_provider_id: str,
    chunker: str | None = None,
    chunker_settings: dict[str, Any] | None = None,
    similarity: str | None = None,
    batch_size: int | None = None,
) -> dict[str, Any]:
    """Create an indexing pipeline for one dataset. Does not launch it.

    The run is created as ``pending``; call :func:`launch_pipeline` to start
    indexing. The provider is probed here for its vector dimension, so a provider
    whose server is unreachable fails this call with a 503 rather than producing
    a run whose every embed message would die.

    The Qdrant collection name is derived from the dataset name plus the resolved
    model and its measured vector size — a model swapped behind an unchanged tag
    still gets its own collection, so vectors of different sizes can never mix.

    Args:
        name: Label for this pipeline. Defaults to the dataset name if empty.
        dataset_id: The dataset to index. It does not need to be prepared yet at
            creation time, but must be before launch.
        embedding_provider_id: Id of a provider whose ``modelType`` is
            ``"embedding"``; anything else is rejected with a 400.
        chunker: Strategy name from :func:`list_chunkers`. Omit for the server
            default.
        chunker_settings: That chunker's own field values, e.g.
            ``{"chunk_size": 1000, "chunk_overlap": 150}``. Keys are snake_case
            and stored verbatim; unknown keys fall back to field defaults.
        similarity: Vector distance metric — ``"cosine"``, ``"dot"`` or
            ``"euclid"``. Omit for the configured default.
        batch_size: How many chunks each embedding message carries.

    Returns:
        The created pipeline, summarized as in :func:`list_pipelines`.
    """
    embed_block: dict[str, Any] = {"provider": embedding_provider_id}
    if similarity:
        embed_block["similarity"] = similarity

    actor_settings: dict[str, Any] = {"embed_chunks": embed_block}
    if chunker or chunker_settings:
        actor_settings["chunk_document"] = {
            "chunker": chunker,
            "settings": chunker_settings or {},
        }
    if batch_size is not None:
        actor_settings["schedule_embeddings"] = {"batchSize": batch_size}

    run = request(
        "POST",
        "/pipeline-runs",
        json={"name": name, "datasetId": dataset_id, "actorSettings": actor_settings},
    )
    return _summarize(run)


@mcp.tool()
def launch_pipeline(pipeline_id: str) -> dict[str, Any]:
    """Launch (or relaunch) a pipeline: chunk, embed and index its dataset.

    Asynchronous — this returns as soon as the seed messages are published, with
    the run flipped to ``running``. Poll :func:`get_pipeline_status` until it
    reads ``completed`` before searching it.

    Refuses with a 409 if the run is already ``running``, or if its dataset is
    not prepared — a pipeline indexes an existing corpus and cannot fetch or
    parse anything itself. Safe to call again on a ``failed`` or ``completed``
    run; a relaunch clears the previous time window.
    """
    return _summarize(request("POST", f"/pipeline-runs/{pipeline_id}/launch"))


@mcp.tool()
def get_pipeline_status(pipeline_id: str) -> dict[str, Any]:
    """Check indexing progress so you know when a pipeline is searchable.

    Returns:
        ``{pipeline_id, name, status, chunks_embedded, chunks_pending,
        started_at, finished_at, collection, dataset_name}``.

        ``status`` is ``pending`` | ``running`` | ``completed`` | ``failed``.
        While ``running``, ``chunks_pending`` counts down as ``chunks_embedded``
        rises. Searching before ``completed`` returns partial results rather
        than an error.
    """
    run = request("GET", f"/pipeline-runs/{pipeline_id}")
    summary = _summarize(run)
    return {
        "pipeline_id": summary["pipeline_id"],
        "name": summary["name"],
        "status": summary["status"],
        "chunks_embedded": run.get("chunksEmbedded", 0),
        "chunks_pending": run.get("chunksPending", 0),
        "started_at": run.get("startedAt"),
        "finished_at": run.get("finishedAt"),
        "collection": summary["collection"],
        "dataset_name": summary["dataset_name"],
    }


@mcp.tool()
def list_pipeline_documents(pipeline_id: str, limit: int = 50) -> list[dict[str, Any]]:
    """Per-document indexing progress for one pipeline.

    A run's unit of progress is a canonical document being chunked and embedded,
    so each row carries ``sourceUrl``, ``status``, ``chunkCount`` and any
    ``error``. Fetch/parse progress is a Dataset concern —
    see :func:`~backend.mcp.tools.datasets.list_dataset_targets`.
    """
    page = request("GET", f"/pipeline-runs/{pipeline_id}/documents", params={"limit": max(1, limit)})
    return page.get("items", [])


@mcp.tool()
def delete_pipeline(pipeline_id: str) -> dict[str, Any]:
    """Delete a pipeline run by id."""
    return request("DELETE", f"/pipeline-runs/{pipeline_id}")
