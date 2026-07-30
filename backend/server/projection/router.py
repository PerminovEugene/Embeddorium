"""Route handlers for the ``/projection`` endpoints."""

from fastapi import APIRouter, Depends
from qdrant_client import QdrantClient

from backend.server.dependencies import get_qdrant_client, get_sql_store
from backend.server.projection.reducers import REDUCERS
from backend.server.projection.schemas import (
    AlgorithmOut,
    AlgorithmParamOut,
    ProjectionRequest,
    ProjectionResponse,
)
from backend.server.projection.service import project
from backend.shared.storage.sql.sql_store import SqlStore

router = APIRouter(prefix="/projection", tags=["projection"])


@router.get("/algorithms", response_model=list[AlgorithmOut])
def list_algorithms():
    """The reduction algorithms this server can run, with their tunables.

    Availability is probed per request rather than cached at import: the answer
    depends on what is installed in *this* container, and reporting it lets the
    UI disable an algorithm with a reason instead of offering a control that
    fails only once the user commits to it.
    """
    return [
        AlgorithmOut(
            id=reducer.id,
            label=reducer.label,
            description=reducer.description,
            available=reducer.availability() is None,
            unavailable_reason=reducer.availability(),
            min_points=reducer.min_points,
            max_points=reducer.max_points,
            axis_prefix=reducer.axis_prefix,
            metric_axes=reducer.metric_axes,
            auto_run=reducer.auto_run,
            params=[
                AlgorithmParamOut(
                    name=param.name,
                    label=param.label,
                    default=param.default,
                    minimum=param.minimum,
                    maximum=param.maximum,
                    step=param.step,
                    description=param.description,
                )
                for param in reducer.params
            ],
        )
        for reducer in REDUCERS.values()
    ]


@router.post("", response_model=ProjectionResponse)
async def create_projection(
    request: ProjectionRequest,
    store: SqlStore = Depends(get_sql_store),
    qdrant: QdrantClient = Depends(get_qdrant_client),
):
    """Lay out a query and its retrieved chunks (plus context) in 2D or 3D."""
    return await project(store, qdrant, request)
