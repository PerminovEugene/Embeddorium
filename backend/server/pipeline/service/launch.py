"""Launch / relaunch a pipeline run (``POST /pipeline-runs/{id}/launch``).

Orchestrates the run-status side of launching: it guards the current status,
verifies the selected Dataset is actually prepared, enqueues indexing work via
``launch_pipeline_index`` (the low-level publisher in ``pipeline/launch.py``),
then advances the run to ``"running"``.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from dramatiq.brokers.rabbitmq import RabbitmqBroker
from fastapi import HTTPException

from backend.server.pipeline.launch import launch_pipeline_index
from backend.server.pipeline.schemas import PipelineRunOut, pipeline_run_to_out
from backend.server.pipeline.service.common import parse_run_id
from backend.shared.models import INDEXABLE_PREPARATION_STATUSES
from backend.shared.storage.sql.sql_store import SqlStore


def _dataset_id_of(run) -> uuid.UUID | None:
    """Resolve the Dataset a run indexes, from its stored dataset snapshot."""
    snapshot = run.dataset if isinstance(run.dataset, dict) else {}
    raw = snapshot.get("id")
    if not raw:
        return None
    try:
        return uuid.UUID(str(raw))
    except (ValueError, TypeError):
        return None


def launch_pipeline_run(
    store: SqlStore, broker: RabbitmqBroker, run_id: str
) -> PipelineRunOut:
    """Launch (or relaunch) a pipeline run by publishing its seed messages.

    Allowed from statuses: ``"pending"``, ``"failed"``, ``"completed"``.
    Returns 409 if the run is already ``"running"``.

    On success the run transitions to ``"running"`` with ``started_at`` set
    to now and ``finished_at`` cleared (so a relaunch starts a clean time
    window even when the previous run had already finished or failed).
    """
    parsed = parse_run_id(run_id)
    run = store.pipeline_runs.get(parsed)
    if run is None:
        raise HTTPException(status_code=404, detail="Pipeline run not found")

    if run.status == "running":
        raise HTTPException(
            status_code=409,
            detail="Pipeline run is already running",
        )

    # A pipeline indexes an already-prepared corpus; it cannot fetch or parse.
    # Resolve the selected Dataset and refuse to start unless it is prepared, so
    # an index is never built from a missing, half-prepared, or stale corpus.
    dataset_id = _dataset_id_of(run)
    if dataset_id is None:
        raise HTTPException(
            status_code=400,
            detail="Pipeline run has no resolvable dataset.",
        )

    dataset = store.datasets.get(dataset_id)
    if dataset is None:
        raise HTTPException(status_code=404, detail="Dataset not found")

    if dataset.preparation_status not in INDEXABLE_PREPARATION_STATUSES:
        raise HTTPException(
            status_code=409,
            detail=(
                f"Dataset '{dataset.name}' is not prepared "
                f"(preparation_status='{dataset.preparation_status}'). "
                "Prepare the dataset before building an index from it."
            ),
        )

    launch_pipeline_index(
        pipeline_id=run.id,
        dataset_id=dataset_id,
        store=store,
        broker=broker,
    )

    # Advance to "running"; clear finished_at so a relaunch starts clean.
    updated = store.pipeline_runs.update_status(
        run.id,
        "running",
        started_at=datetime.now(tz=timezone.utc),
        reset_finished=True,
    )
    return pipeline_run_to_out(updated or run)
