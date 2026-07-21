"""Dramatiq launcher for the schedule_embeddings worker (pipeline stage 4)."""

import logging

import dramatiq

from backend.actors.schedule_embeddings_actor.handler import (
    schedule_embeddings as _schedule_embeddings,
)
from backend.shared.clients.queue.queue_client import QueueClient
from backend.shared.clients.queue.queue_names import (
    SCHEDULE_EMBEDDINGS_ACTOR,
    SCHEDULE_EMBEDDINGS_QUEUE,
)
from backend.shared.log_routing import log_to
from backend.shared.logging_config import configure_logging
from backend.shared.storage.sql.core.engine import SqlPoolConfig
from backend.shared.storage.sql.sql_store import SqlStore

configure_logging()

logger = logging.getLogger(__name__)

rabbitmq_broker = QueueClient().create("schedule_embeddings")
dramatiq.set_broker(rabbitmq_broker)

# pool_size=2, max_overflow=3: dramatiq gives this worker its own concurrency
# via processes/threads, so the pool only needs to satisfy one process's
# threads, not the whole worker. See SqlPoolConfig for the full reasoning.
sql_store = SqlStore(
    pool_config=SqlPoolConfig(pool_size=2, max_overflow=3),
    application_name=SCHEDULE_EMBEDDINGS_ACTOR,
)


@dramatiq.actor(
    queue_name=SCHEDULE_EMBEDDINGS_QUEUE,
    actor_name=SCHEDULE_EMBEDDINGS_ACTOR,
    max_retries=3,
)
def schedule_embeddings(*, document_id: str, pipeline_id: str) -> None:
    # Indexing is not tied to any crawl target, so logs go to this run's root.
    with log_to(None, pipeline_id=pipeline_id):
        _schedule_embeddings(
            document_id=document_id,
            pipeline_id=pipeline_id,
            store=sql_store,
        )
