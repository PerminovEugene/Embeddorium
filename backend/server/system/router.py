"""Route handlers for the ``/system`` endpoints.

One endpoint so far: the workspace reset behind Settings → Maintenance in the
UI. It answers 200 even when a store failed, carrying the per-store report —
the caller needs to know that Postgres was emptied but Qdrant was unreachable,
and a bare 5xx would say only that "something" went wrong after an irreversible
operation had already half-run.
"""

from fastapi import APIRouter, Depends, HTTPException
from qdrant_client import QdrantClient

from backend.server.dependencies import get_qdrant_client, get_sql_store
from backend.server.system.maintenance import wipe_everything
from backend.server.system.schemas import (
    SystemResetIn,
    SystemResetOut,
    report_to_out,
)
from backend.shared.storage.sql.sql_store import SqlStore

router = APIRouter(tags=["system"])


@router.post(
    "/system/reset",
    response_model=SystemResetOut,
    response_model_by_alias=True,
)
async def reset_system(
    payload: SystemResetIn,
    store: SqlStore = Depends(get_sql_store),
    qdrant: QdrantClient = Depends(get_qdrant_client),
) -> SystemResetOut:
    """Delete every dataset, pipeline, vector, queued message and artifact."""
    if not payload.confirm:
        raise HTTPException(
            status_code=400,
            detail="This deletes all data in Postgres, Qdrant and RabbitMQ. Re-send with confirm=true to proceed.",
        )
    return report_to_out(wipe_everything(store=store, qdrant=qdrant))
