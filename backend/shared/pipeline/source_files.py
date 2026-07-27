"""Land large raw/parsed source text as files under the **Dataset**-owned
artifact tree, not on the Postgres heap and not under any pipeline run.

Canonical parsed documents (and the raw bytes they were parsed from) belong to
the Dataset — the reusable corpus boundary — so they live under::

    {DATASETS_DIR}/{dataset_uuid}/{kind}/{source_id}/content.{ext}

where ``{kind}`` is ``"raw"`` (fetched bytes) or ``"parsed"`` (normalised text).
A single prepared Dataset is therefore consumed by any number of pipelines
without the corpus ever being copied into a pipeline-run directory. Storing text
in files rather than DB columns:

- Avoids bloating the DB with multi-megabyte blobs (raw XML can be several MB).
- Keeps the canonical corpus together under one dataset-scoped tree, deleted
  when the Dataset is deleted (:func:`delete_dataset_files`).
- Survives host/container mount differences because the DB stores only the
  *relative* path, resolved against the artifact roots below.

Backward compatibility
----------------------
Before the dataset/pipeline split, these files lived under the per-pipeline-run
tree (``{PIPELINE_RUNS_DIR}/{run-folder}/sources/{source_id}/{kind}/...``).
:func:`read_source_file` resolves a stored relative path against the Dataset root
first and transparently falls back to the legacy pipeline-run root, so existing
rows keep resolving during and after migration without a destructive move.
"""

from __future__ import annotations

import shutil
from pathlib import Path
from typing import Optional

from backend.shared.config import DATASETS_DIR as _DATASETS_DIR_STR
from backend.shared.config import PIPELINE_RUNS_DIR as _PIPELINE_RUNS_DIR_STR

# Module-level so tests can monkeypatch:
#   monkeypatch.setattr(backend.shared.pipeline.source_files, "DATASETS_DIR", tmp)
DATASETS_DIR: Path = Path(_DATASETS_DIR_STR)
# Legacy root, kept only so read_source_file can resolve pre-split rows.
PIPELINE_RUNS_DIR: Path = Path(_PIPELINE_RUNS_DIR_STR)

# Sentinel bucket used when dataset_id is unexpectedly absent (defensive; the
# preparation flow always has a dataset).
_NO_DATASET = "_no_dataset"


def write_source_file(
    *,
    dataset_id: Optional[str],
    source_id: str,
    kind: str,
    content: str,
    extension: str,
) -> str:
    """Write *content* to the Dataset artifact tree; return its relative path.

    The on-disk layout is::

        {DATASETS_DIR}/{dataset_id}/{kind}/{source_id}/content.{ext}

    The returned relative path (``"{dataset_id}/{kind}/{source_id}/content.{ext}"``)
    is captured at write time and stored verbatim in the DB.

    Args:
        dataset_id: The owning Dataset's UUID (string). ``None`` routes to the
            ``_no_dataset`` sentinel bucket (defensive only).
        source_id: Unique identifier for the source, typically
            ``str(crawl_target_id)``.
        kind: Artifact kind — ``"raw"`` (fetched bytes) or ``"parsed"``
            (normalised text output).
        content: The text to persist, written UTF-8.
        extension: File extension **without** a leading dot (e.g. ``"xml"``).

    Returns:
        Relative path string suitable for storage in the DB.
    """
    bucket = dataset_id if dataset_id else _NO_DATASET
    rel_path = f"{bucket}/{kind}/{source_id}/content.{extension}"
    abs_path = DATASETS_DIR / rel_path
    abs_path.parent.mkdir(parents=True, exist_ok=True)
    abs_path.write_text(content, encoding="utf-8")
    return rel_path


def read_source_file(relative_path: str) -> str:
    """Read a previously-written source file, resolving new **or** legacy paths.

    The stored *relative_path* is resolved against the Dataset root first and,
    only if that file does not exist, against the legacy pipeline-run root — so
    rows written before the dataset/pipeline split keep resolving. A falsy value
    returns ``""`` immediately.

    Returns:
        The file's text content decoded as UTF-8 (``errors="replace"``), or
        ``""`` when *relative_path* is falsy.
    """
    if not relative_path:
        return ""
    return resolve_source_file_path(relative_path).read_text(encoding="utf-8", errors="replace")


def resolve_source_file_path(relative_path: str) -> Path:
    """Resolve a stored artifact path to the filesystem location used to read it.

    Dataset-owned artifacts resolve under :data:`DATASETS_DIR`. Existing
    pre-split rows transparently fall back to :data:`PIPELINE_RUNS_DIR`, matching
    :func:`read_source_file`. When neither candidate exists, return the Dataset
    path so diagnostics point at the location where a current artifact belongs.
    """
    dataset_path = DATASETS_DIR / relative_path
    if dataset_path.exists():
        return dataset_path
    legacy_path = PIPELINE_RUNS_DIR / relative_path
    if legacy_path.exists():
        return legacy_path
    return dataset_path


def extension_for_content_type(content_type: Optional[str]) -> str:
    """Map an HTTP content-type string to a sensible file extension.

    Matching is substring-based so both ``"application/xml"`` and
    ``"text/xml; charset=utf-8"`` map to ``"xml"``.

    Returns:
        ``"xml"``, ``"html"``, or ``"txt"`` (the catch-all fallback).
    """
    if not content_type:
        return "txt"
    ct = content_type.lower()
    if "xml" in ct:
        return "xml"
    if "html" in ct:
        return "html"
    return "txt"


def dataset_dir(dataset_id: str) -> Path:
    """Return the absolute path to a Dataset's artifact root."""
    return DATASETS_DIR / dataset_id


def delete_dataset_files(dataset_id: str) -> None:
    """Delete all on-disk artefacts (raw + parsed) owned by a Dataset.

    ``ignore_errors=True`` keeps the call safe when the directory does not exist
    (dataset created but never prepared, or already cleaned).
    """
    shutil.rmtree(DATASETS_DIR / dataset_id, ignore_errors=True)


def delete_run_files(pipeline_id: str) -> None:
    """Delete a pipeline run's on-disk artefacts (logs/diagnostics only).

    The canonical corpus is Dataset-owned and lives elsewhere
    (:func:`delete_dataset_files`), so deleting a run only sweeps its
    run-specific tree under ``PIPELINE_RUNS_DIR``. The run folder may be named
    ``{pipeline_id}__{name}``, and the caller does not resolve run names, so
    every ``{pipeline_id}*`` sibling is removed. ``ignore_errors=True`` keeps
    the call safe when the directory does not exist.
    """
    for path in PIPELINE_RUNS_DIR.glob(f"{pipeline_id}*"):
        shutil.rmtree(path, ignore_errors=True)
