"""Load per-actor settings at actor runtime, for both workflows.

There are two config scopes, matching the two workflows:

* **Dataset preparation** — :func:`load_prep_config` reads the Dataset's
  ``prep_config`` (validate/fetch/parse/filter/discovered-links) by
  ``dataset_id``. :func:`load_dataset_source_type` reads the Dataset's
  ``source_type`` the same way.
* **Pipeline indexing** — :func:`load_actor_configs` reads a run's
  ``actor_configs`` (chunk/embed/vector/schedule_embeddings) by ``pipeline_id``.

Both cache per-process: a ``PipelineRun`` snapshot is immutable after creation,
and a Dataset's ``prep_config`` is invalidated (status reset to
``not_prepared``) rather than mutated mid-preparation, so a cached value is
never stale within a single preparation/indexing run.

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

# Parsed preparation configs cached by dataset_id.
_prep_configs: dict[str, DatasetPreparationConfig] = {}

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
    """Return the Dataset's parsed ``DatasetPreparationConfig`` (cached).

    Source-preparation concerns only (validation, fetching, filtering, parser
    selection, discovered-link processing). Unlike the indexing loader this
    always returns a config: every block has defaults, so an absent or
    unparseable snapshot degrades to "all defaults" rather than ``None``.
    """
    if not dataset_id:
        return DatasetPreparationConfig()

    key = str(dataset_id)
    cached = _prep_configs.get(key)
    if cached is not None:
        return cached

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

    _prep_configs[key] = cfg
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
