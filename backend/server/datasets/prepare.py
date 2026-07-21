"""Seed Dataset preparation (``POST /datasets/{id}/prepare``).

Preparation is the Dataset-owned workflow that turns configured sources into
canonical parsed documents: validate → fetch → filter → parse → process
discovered links. It is scoped entirely by ``dataset_id`` and creates **no**
chunks, embeddings or vector collections — a Dataset can be fully prepared
before any pipeline exists.

Both dataset kinds seed the same ``validate_source`` actor (the shared entry
point); the actor picks its validation strategy from the Dataset's source type.

Web dataset   → one ``validate_source`` message for ``dataset.url``.
Local dataset → one ``validate_source`` message per matching file under each
                path in ``dataset.paths``.
"""

from __future__ import annotations

import logging
import uuid
from pathlib import Path
from typing import List

import dramatiq

from backend.server.source_files.source_root import resolve_for_seed
from backend.shared.clients.queue.queue_client import QueueClient
from backend.shared.clients.queue.queue_names import (
    VALIDATE_SOURCE_ACTOR,
    VALIDATE_SOURCE_QUEUE,
)
from backend.shared.clients.queue.validate_source_payload import ValidateSourcePayload

logger = logging.getLogger(__name__)

_LOCAL_FILE_GLOB = "*.xml"


def _field(dataset, name: str, default=None):
    """Read *name* from a domain ``Dataset`` or an equivalent mapping.

    The router passes the domain object; tests and admin callers may pass a
    plain dict of the same shape. Supporting both keeps the seeding logic (which
    is really about path dispatch) independent of the caller's representation.
    """
    if isinstance(dataset, dict):
        return dataset.get(name, default)
    return getattr(dataset, name, default)


def ensure_scheme(url: str) -> str:
    """Prepend ``https://`` when no scheme is present."""
    if not url.startswith(("http://", "https://")):
        return f"https://{url}"
    return url


def seed_dataset_preparation(
    *,
    dataset_id: uuid.UUID,
    dataset,
    broker=None,
) -> int:
    """Publish preparation seed messages for *dataset_id*.

    Returns the number of messages enqueued.

    Parameters
    ----------
    dataset_id:
        UUID of the ``datasets`` row being prepared.
    dataset:
        The domain ``Dataset`` (web or local) whose sources are seeded.
    broker:
        Dramatiq broker to enqueue on. When ``None`` a fresh ``QueueClient``
        broker is created; inject the shared broker in the server, or a mock in
        tests.
    """
    if broker is None:
        # Build a local broker to enqueue on. We deliberately do NOT call
        # ``dramatiq.set_broker`` here: enqueueing uses this local instance
        # directly, and mutating the process-global broker would swap it out
        # from under whatever the app configured at startup.
        broker = QueueClient().create("dataset_prepare")

    source_type = _field(dataset, "source_type")
    dataset_id_str = str(dataset_id)

    if source_type == "web":
        count = _seed_web(dataset=dataset, dataset_id_str=dataset_id_str, broker=broker)
    elif source_type == "local":
        count = _seed_local(
            dataset=dataset, dataset_id_str=dataset_id_str, broker=broker
        )
    else:
        raise ValueError(
            f"Unsupported dataset source_type: {source_type!r}. Expected 'web' or 'local'."
        )

    logger.info(
        "dataset_preparation_seeded dataset_id=%s source_type=%s messages=%d",
        dataset_id_str,
        source_type,
        count,
    )
    return count


def _enqueue_validate_source(*, url: str, dataset_id_str: str, broker) -> None:
    """Publish one validate_source message for *url* (web URL or file path)."""
    payload = ValidateSourcePayload(url=url, dataset_id=dataset_id_str)
    broker.enqueue(
        dramatiq.Message(
            queue_name=VALIDATE_SOURCE_QUEUE,
            actor_name=VALIDATE_SOURCE_ACTOR,
            args=[],
            kwargs=payload.to_actor_kwargs(),
            options={},
        )
    )


def _seed_web(*, dataset, dataset_id_str: str, broker) -> int:
    """Enqueue a single validate-source message for a web dataset."""
    url = ensure_scheme(_field(dataset, "url", "") or "")

    _enqueue_validate_source(url=url, dataset_id_str=dataset_id_str, broker=broker)
    logger.info("enqueued web seed url=%s dataset_id=%s", url, dataset_id_str)
    return 1


def _seed_local(*, dataset, dataset_id_str: str, broker) -> int:
    """Enumerate matching files and enqueue one validate-source message each.

    Each entry in ``dataset.paths`` is either a path relative to the source root
    (as produced by the UI's server-side source-file browser) or an absolute
    path (admin/API use case). A file entry is enqueued directly; a directory
    entry is enumerated recursively for XML files so nested subfolders are
    included.
    """
    paths: List[str] = list(_field(dataset, "paths") or [])
    count = 0

    for root_path in paths:
        p = resolve_for_seed(root_path)

        if p.is_dir():
            matched_files: List[Path] = sorted(p.rglob(_LOCAL_FILE_GLOB))
        elif p.suffix:
            # Classified by suffix so a not-yet-on-disk file path is still
            # enqueued (the validate_source local strategy rejects missing
            # files with a skip).
            matched_files = [p]
        else:
            logger.warning(
                "local seed path is not a file (no suffix) or an existing directory, skipping path=%s",
                root_path,
            )
            matched_files = []

        for file_path in matched_files:
            _enqueue_validate_source(
                url=str(file_path), dataset_id_str=dataset_id_str, broker=broker
            )
            count += 1

        logger.info(
            "enqueued local seed path=%s files=%d", root_path, len(matched_files)
        )

    return count
