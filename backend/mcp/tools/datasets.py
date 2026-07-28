"""Dataset tools — the ``Datasets`` page of the UI, as MCP tools.

A Dataset is the reusable corpus boundary. It owns *where content comes from*
(a web seed URL to crawl, or local files) and *how it becomes text*: validation,
fetching, filtering, parsing, and how far discovered links are followed. Turning
those sources into canonical parsed documents is **preparation**, and it is a
Dataset-owned step that produces no chunks, embeddings or vector collections.

This is the part of the lifecycle most easily missed: a pipeline indexes an
*already-prepared* corpus and cannot fetch or parse anything itself, so
``POST /pipeline-runs/{id}/launch`` refuses with 409 unless the Dataset reached
``prepared`` or ``prepared_with_errors``. The order is always:

    create_dataset -> update_prep_config (optional) -> prepare_dataset
      -> poll get_dataset_status until it is prepared
      -> create_pipeline -> launch_pipeline

Changing the preparation config invalidates the prepared corpus: the server
resets the Dataset to ``not_prepared``, because documents produced under the old
settings no longer describe what the config asks for.
"""

from __future__ import annotations

from typing import Any

from backend.mcp.app import mcp
from backend.mcp.client import collect, request

# Preparation states from which a pipeline may index (mirrors
# ``INDEXABLE_PREPARATION_STATUSES``). ``prepared_with_errors`` counts: some
# sources failed, but the documents that did parse are indexable.
INDEXABLE_STATUSES = ("prepared", "prepared_with_errors")


@mcp.tool()
def list_datasets() -> list[dict[str, Any]]:
    """List every dataset with its preparation state.

    Each entry carries ``{id, name, sourceType, preparationStatus, preparedAt,
    preparationGeneration, corpusFingerprint, createdAt}`` plus ``url`` (web) or
    ``paths`` (local). ``preparationStatus`` is what gates indexing — see
    :func:`get_dataset_status`.
    """
    return collect("/datasets")


@mcp.tool()
def list_source_files(path: str = "") -> dict[str, Any]:
    """Browse the mounted local source tree, one directory level at a time.

    Local datasets are configured with paths **relative to the source root**,
    which the backend resolves to real files when preparation is seeded. Use this
    to discover valid paths instead of guessing host paths that the server
    container cannot see.

    Args:
        path: Directory to list, relative to the source root. ``""`` is the root.

    Returns:
        ``{path, parent, entries}`` where each entry is ``{name, path, type}``
        and ``type`` is ``"dir"`` or ``"file"``. Feed the ``path`` values
        straight into :func:`create_dataset`.
    """
    return request("GET", "/source-files", params={"path": path})


@mcp.tool()
def create_dataset(
    name: str,
    source_type: str,
    url: str | None = None,
    paths: list[str] | None = None,
) -> dict[str, Any]:
    """Create a dataset from a web seed URL or a set of local files.

    Creation only records the sources; nothing is fetched until
    :func:`prepare_dataset`. The new dataset starts at ``not_prepared``.

    Args:
        name: Human-readable label. It also seeds the Qdrant collection name of
            any pipeline built from this dataset.
        source_type: ``"web"`` or ``"local"``.
        url: Seed URL to crawl. Required for ``"web"``; the crawler follows links
            from this page as far as the preparation config's ``max_depth``
            allows (see :func:`update_prep_config`).
        paths: Source-root-relative file or directory paths. Required for
            ``"local"``; a directory is enumerated recursively for XML files.
            Get valid values from :func:`list_source_files`.

    Returns:
        The created dataset, including its generated ``id``.
    """
    if source_type == "web":
        if not url:
            raise ValueError("A web dataset needs a seed `url`.")
        payload: dict[str, Any] = {"name": name, "sourceType": "web", "url": url}
    elif source_type == "local":
        if not paths:
            raise ValueError("A local dataset needs `paths`. Use list_source_files() to find them.")
        payload = {"name": name, "sourceType": "local", "paths": list(paths)}
    else:
        raise ValueError(f"Unknown source_type {source_type!r}; expected 'web' or 'local'.")
    return request("POST", "/datasets", json=payload)


@mcp.tool()
def get_prep_config(dataset_id: str) -> dict[str, Any]:
    """Read a dataset's preparation config, fully resolved with defaults.

    The five blocks, all **snake_case**:

    * ``validate_source`` — ``normalize_urls``, ``dedup``.
    * ``fetch_source`` — ``verify_tls``, ``timeout_seconds``,
      ``allowed_content_types`` (comma-separated; empty means no extra
      restriction beyond what the parser registry supports).
    * ``parse_source`` — ``parser`` (``"auto"`` selects by content type).
    * ``filter_documents`` — ``enabled``, ``keywords`` (include list),
      ``exclude_keywords``. Exclude wins over include.
    * ``schedule_discovered_links`` — ``follow_child_links``,
      ``follow_cross_domain``, ``max_depth``. This is the single source of truth
      for crawl scope; the seed page is depth 0.
    """
    return request("GET", f"/datasets/{dataset_id}/prep-config")


def _merge(base: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    """Overlay *patch* onto *base*, one level into each actor block.

    The API's PUT replaces the whole config, so sending only the block you care
    about would silently reset the other four to their defaults. Merging against
    the current config here makes the tool a patch, which is what a caller
    adjusting one knob means.
    """
    merged = dict(base)
    for key, value in patch.items():
        current = merged.get(key)
        if isinstance(current, dict) and isinstance(value, dict):
            merged[key] = {**current, **value}
        else:
            merged[key] = value
    return merged


@mcp.tool()
def update_prep_config(dataset_id: str, config: dict[str, Any]) -> dict[str, Any]:
    """Patch a dataset's preparation config, then re-prepare it.

    ``config`` is merged over the current one block by block, so passing
    ``{"schedule_discovered_links": {"max_depth": 1}}`` changes crawl depth and
    leaves fetching, parsing and filtering alone. See :func:`get_prep_config`
    for every available key.

    **This invalidates the prepared corpus.** The returned dataset comes back at
    ``not_prepared``, because documents produced under the old settings no longer
    match what the config describes — call :func:`prepare_dataset` afterwards.
    Existing pipelines keep their own provenance and are not repointed.

    Fails with a 409 while a preparation run is in flight; wait for it to finish.

    Args:
        dataset_id: The dataset to configure.
        config: Partial config, snake_case, keyed by actor block.
    """
    current = request("GET", f"/datasets/{dataset_id}/prep-config") or {}
    return request("PUT", f"/datasets/{dataset_id}/prep-config", json=_merge(current, config))


@mcp.tool()
def prepare_dataset(dataset_id: str, force: bool = False) -> dict[str, Any]:
    """Start preparation: fetch and parse the dataset's sources into documents.

    Asynchronous — this returns as soon as the work is queued, with the dataset
    flipped to ``preparing``. Poll :func:`get_dataset_status` until it reads
    ``prepared`` or ``prepared_with_errors`` before building a pipeline from it.

    Preparation always starts from a clean corpus: artifacts from a previous
    preparation are removed first. That reset is unconditional, because
    preparation re-derives the whole corpus and because leftover crawl targets
    would make the new run a silent no-op (every seed dedups against them).

    Args:
        dataset_id: The dataset to prepare.
        force: Required when the reset would also delete relevance judgments
            annotated against the old documents. Without it the server refuses
            with a 409 naming how many would be lost.

    Returns:
        The dataset, now ``preparing``.
    """
    return request("POST", f"/datasets/{dataset_id}/prepare", params={"force": str(force).lower()})


@mcp.tool()
def get_dataset_status(dataset_id: str) -> dict[str, Any]:
    """Check whether a dataset's corpus is ready to be indexed.

    This is the poll target between :func:`prepare_dataset` and
    :func:`~backend.mcp.tools.pipelines.create_pipeline`.

    Returns:
        ``{dataset_id, name, source_type, preparation_status, prepared_at,
        preparation_generation, corpus_fingerprint, document_count,
        target_count, indexable}``.

        ``preparation_status`` is one of ``not_prepared`` | ``preparing`` |
        ``prepared`` | ``prepared_with_errors`` | ``failed``. ``indexable`` is
        the derived answer to "can a pipeline launch against this now?" — true
        for the two prepared states. ``document_count`` is how many canonical
        documents the corpus holds; a prepared dataset with zero documents means
        every source was skipped or filtered out, which
        :func:`list_dataset_targets` will explain.
    """
    dataset = request("GET", f"/datasets/{dataset_id}")
    corpus = request("GET", f"/datasets/{dataset_id}/corpus")
    # limit=1 asks the targets endpoint for its `total` without paying for rows.
    targets = request("GET", f"/datasets/{dataset_id}/targets", params={"limit": 1})
    status = str(dataset.get("preparationStatus", ""))
    return {
        "dataset_id": str(dataset["id"]),
        "name": dataset.get("name"),
        "source_type": dataset.get("sourceType"),
        "preparation_status": status,
        "prepared_at": dataset.get("preparedAt"),
        "preparation_generation": corpus.get("preparationGeneration"),
        "corpus_fingerprint": corpus.get("corpusFingerprint"),
        "document_count": corpus.get("documentCount", 0),
        "target_count": targets.get("total", 0),
        "indexable": status in INDEXABLE_STATUSES,
    }


@mcp.tool()
def list_dataset_targets(dataset_id: str, limit: int = 50) -> list[dict[str, Any]]:
    """Per-source progress through preparation — one row per URL or file.

    The place to look when a dataset prepared with fewer documents than expected:
    each target carries its ``status``, its crawl ``depth`` (the seed is 0), and
    a ``skipReason``/``error`` explaining why it produced no document.

    Args:
        dataset_id: The dataset whose sources to inspect.
        limit: Maximum rows to return, oldest first (the crawl order).
    """
    page = request("GET", f"/datasets/{dataset_id}/targets", params={"limit": max(1, limit)})
    return page.get("items", [])


@mcp.tool()
def list_dataset_documents(dataset_id: str, limit: int = 50) -> list[dict[str, Any]]:
    """List the canonical parsed documents preparation produced for a dataset.

    These are what a pipeline chunks and embeds. Use it to confirm a corpus holds
    real content — and what it is — before spending an indexing run on it.

    Args:
        dataset_id: The dataset whose corpus to list.
        limit: Maximum documents to return (server caps this page at 100).
    """
    page = request("GET", f"/datasets/{dataset_id}/documents", params={"limit": max(1, min(limit, 100))})
    return page.get("items", [])


@mcp.tool()
def delete_dataset(dataset_id: str) -> dict[str, Any]:
    """Delete a dataset and its on-disk artifacts (raw + parsed documents).

    Pipeline-run logs are untouched.
    """
    return request("DELETE", f"/datasets/{dataset_id}")
