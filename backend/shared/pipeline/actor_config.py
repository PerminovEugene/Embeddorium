"""Load per-actor settings at actor runtime, for both workflows.

There are two config scopes, matching the two workflows:

* **Dataset preparation** — :func:`load_prep_config` reads the Dataset's
  ``prep_config`` (validate/fetch/parse/filter/discovered-links) by
  ``dataset_id``. :func:`load_dataset_source_type` reads the Dataset's
  ``source_type`` the same way.
* **Pipeline indexing** — :func:`load_actor_configs` reads a run's
  ``actor_configs`` (chunk/embed/vector/schedule_embeddings) by ``pipeline_id``.

A ``PipelineRun``'s ``actor_configs`` and a Dataset's ``source_type`` are
immutable once written, so both are cached per-process. A Dataset's
``prep_config`` is **not**: ``PUT /datasets/{id}/prep-config`` rewrites it in
the API process, which cannot reach a Dramatiq worker's memory. Caching it
would pin every worker to whatever it loaded first and silently ignore edited
crawl scope (``max_depth``, ``follow_child_links``, keyword filters) until the
containers restarted, so :func:`load_prep_config` re-reads the row on every
call. That is one primary-key lookup per message — nothing against a fetch or
a parse.

Loading never hard-fails: a missing/unparseable config returns ``None`` (or
model defaults), so an actor degrades to defaults instead of crashing.
"""

from __future__ import annotations

import logging
import uuid
from typing import Optional

from backend.shared.models import DatasetPreparationConfig, PipelineActorConfigs
from backend.shared.storage.sql.sql_store import SqlStore

logger = logging.getLogger(__name__)

# Parsed indexing configs cached by pipeline_id.
_configs: dict[str, PipelineActorConfigs] = {}

# Preparation configs are deliberately NOT cached — see the module docstring.

# Dataset source types ("web" / "local") cached by dataset_id.
_source_types: dict[str, str] = {}


def load_actor_configs(
    store: SqlStore, pipeline_id: Optional[str]
) -> Optional[PipelineActorConfigs]:
    """Return this run's parsed ``PipelineActorConfigs`` (cached), or ``None``.

    Indexing concerns only (chunker, embeddings, vector store, batching).
    ``None`` signals "no run-specific config" so the caller uses defaults.
    """
    if not pipeline_id:
        return None

    key = str(pipeline_id)
    cached = _configs.get(key)
    if cached is not None:
        return cached

    try:
        run = store.pipeline_runs.get(uuid.UUID(key))
    except (ValueError, TypeError):
        return None
    if run is None:
        return None

    try:
        cfg = PipelineActorConfigs.model_validate(run.actor_configs)
    except Exception:
        logger.warning("could not parse actor_configs for pipeline_id=%s", key)
        return None

    _configs[key] = cfg
    return cfg


def load_prep_config(
    store: SqlStore, dataset_id: Optional[str]
) -> DatasetPreparationConfig:
    """Return the Dataset's parsed ``DatasetPreparationConfig``.

    Source-preparation concerns only (validation, fetching, filtering, parser
    selection, discovered-link processing). Unlike the indexing loader this
    always returns a config: every block has defaults, so an absent or
    unparseable snapshot degrades to "all defaults" rather than ``None``.

    Read fresh every call: this config is editable between preparation runs and
    the writer lives in another process, so a per-process cache would serve a
    stale crawl scope until the worker restarted.
    """
    if not dataset_id:
        return DatasetPreparationConfig()

    key = str(dataset_id)

    try:
        raw = store.datasets.get_prep_config(uuid.UUID(key))
    except (ValueError, TypeError):
        return DatasetPreparationConfig()
    if raw is None:
        return DatasetPreparationConfig()

    try:
        cfg = DatasetPreparationConfig.model_validate(raw)
    except Exception:
        logger.warning("could not parse prep_config for dataset_id=%s", key)
        return DatasetPreparationConfig()

    return cfg


def load_dataset_source_type(
    store: SqlStore, dataset_id: Optional[str]
) -> Optional[str]:
    """Return the Dataset's ``source_type`` ("web"/"local"), cached.

    ``None`` signals "unresolvable" (absent id or missing row); callers then
    fall back to inferring the source type from the message itself (URL scheme
    / ``file://`` prefix).
    """
    if not dataset_id:
        return None

    key = str(dataset_id)
    cached = _source_types.get(key)
    if cached is not None:
        return cached

    try:
        dataset = store.datasets.get(uuid.UUID(key))
    except (ValueError, TypeError):
        return None
    if dataset is None:
        return None

    source_type = getattr(dataset, "source_type", None)
    if not isinstance(source_type, str) or not source_type:
        logger.warning("dataset has no source_type for dataset_id=%s", key)
        return None

    _source_types[key] = source_type
    return source_type
