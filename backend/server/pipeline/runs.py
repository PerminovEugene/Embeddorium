"""Pipeline-run utilities for the matcher API.

The DB-search source mode lists ingestion *pipeline runs* recorded in Postgres
(``pipeline_runs``), each of which already captures the collection it populated
and the embedding provider/model it was built with. Selecting a run therefore
reuses exactly that run's launch configuration, so a query is embedded with the
same model the collection was indexed with (no more dimension/model mismatches).
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Optional

from backend.shared.models import PipelineRun
from backend.shared.storage.sql.sql_store import SqlStore


def _serialize(run: PipelineRun) -> dict:
    """Flatten a run into the shape the UI's run selector consumes."""
    actor_cfg = run.actor_configs
    vector_store_cfg = actor_cfg.get("vector_store", {})
    chunk_cfg = actor_cfg.get("chunk_document", {})
    # Provider snapshot lives in actor_configs.embed_chunks.provider.
    provider = actor_cfg.get("embed_chunks", {}).get("provider", {})
    provider_config = provider.get("config", {})
    dataset = run.dataset

    return {
        "id": str(run.id),
        "name": run.name or "",
        "datasetName": dataset.get("name", ""),
        "datasetSourceType": dataset.get("source_type", ""),
        "collection": vector_store_cfg.get("collection", ""),
        "embedProvider": provider.get("provider_type", ""),
        "embedModel": (
            provider_config.get("model_name")
            or provider.get("model_name")
            or provider.get("model", "")
        ),
        "similarity": vector_store_cfg.get("similarity", ""),
        "chunkSize": chunk_cfg.get("chunk_size"),
        "chunkOverlap": chunk_cfg.get("chunk_overlap"),
        "status": run.status,
        "createdAt": run.created_at.isoformat() if run.created_at else None,
    }


def list_pipeline_runs(store: SqlStore) -> list:
    """Return every recorded pipeline run, newest first, for the run selector."""
    return [_serialize(run) for run in store.pipeline_runs.list_recent()]


def get_pipeline_run(store: SqlStore, run_id: str) -> Optional[PipelineRun]:
    """Load a single run by id, or ``None`` if the id is unknown/malformed."""
    try:
        parsed = uuid.UUID(str(run_id))
    except (ValueError, TypeError):
        return None

    return store.pipeline_runs.get(parsed)


@dataclass(frozen=True)
class RunDenseContext:
    """Everything needed to read or write a run's dense vectors.

    Read off the run's *saved launch configuration*, never off user input: a
    query must be embedded by the same model that indexed the collection, or
    the vectors it is compared against live in a different space (and, at best,
    a different number of dimensions).
    """

    collection: str
    provider_type: str
    model_type: str
    provider_config: dict


def run_dense_context(run: PipelineRun) -> RunDenseContext:
    """Extract a run's collection and embedding-provider snapshot."""
    actor_cfg = run.actor_configs
    provider = actor_cfg.get("embed_chunks", {}).get("provider", {})
    return RunDenseContext(
        collection=actor_cfg.get("vector_store", {}).get("collection", ""),
        provider_type=provider.get("provider_type", ""),
        model_type=provider.get("model_type") or "embedding",
        provider_config=provider.get("config") or provider,
    )
