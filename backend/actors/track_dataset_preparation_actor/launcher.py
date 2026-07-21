"""Dramatiq launcher for the track_dataset_preparation worker.

The preparation-side counterpart of ``track_pipeline_status_actor``. It is not
tied to any single crawl target and has no pipeline run, so it logs to the
global log root (``log_to(None)``).
"""

import logging

import dramatiq

from backend.actors.track_dataset_preparation_actor.handler import (
    track_dataset_preparation as _track_dataset_preparation,
)
from backend.shared.clients.queue.queue_client import QueueClient
from backend.shared.clients.queue.queue_names import (
    TRACK_DATASET_PREPARATION_ACTOR,
    TRACK_DATASET_PREPARATION_QUEUE,
)
from backend.shared.log_routing import log_to
from backend.shared.logging_config import configure_logging
from backend.shared.storage.sql.core.engine import SqlPoolConfig
from backend.shared.storage.sql.sql_store import SqlStore

configure_logging()

logger = logging.getLogger(__name__)

rabbitmq_broker = QueueClient().create("track_dataset_preparation")
dramatiq.set_broker(rabbitmq_broker)

# pool_size=2, max_overflow=3: dramatiq gives this worker its own concurrency
# via processes/threads, so the pool only needs to satisfy one process's
# threads, not the whole worker. See SqlPoolConfig for the full reasoning.
sql_store = SqlStore(
    pool_config=SqlPoolConfig(pool_size=2, max_overflow=3),
    application_name=TRACK_DATASET_PREPARATION_ACTOR,
)


@dramatiq.actor(
    queue_name=TRACK_DATASET_PREPARATION_QUEUE,
    actor_name=TRACK_DATASET_PREPARATION_ACTOR,
    max_retries=3,
)
def track_dataset_preparation(*, dataset_id: str) -> None:
    with log_to(None):
        _track_dataset_preparation(
            dataset_id=dataset_id,
            store=sql_store,
        )
