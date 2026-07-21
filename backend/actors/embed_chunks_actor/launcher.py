"""Dramatiq launcher for the embed_chunks worker (pipeline stage 7)."""

import logging
import uuid
from typing import List, Optional

import dramatiq

from backend.actors.embed_chunks_actor.handler import (
    embed_chunks as _embed_chunks,
    get_embed_client_and_size,
)
from backend.shared.clients.queue.queue_client import QueueClient
from backend.shared.clients.queue.queue_names import (
    EMBED_CHUNKS_ACTOR,
    EMBED_CHUNKS_QUEUE,
)
from backend.shared.log_routing import log_to
from backend.shared.logging_config import configure_logging
from backend.shared.models import PipelineActorConfigs
from backend.shared.storage.sql.core.engine import SqlPoolConfig
from backend.shared.storage.sql.sql_store import SqlStore
from backend.shared.storage.vector.vector_store import (
    VectorStore,
    similarity_to_distance,
)

configure_logging()

logger = logging.getLogger(__name__)

rabbitmq_broker = QueueClient().create("embed_chunks")
dramatiq.set_broker(rabbitmq_broker)

# pool_size=2, max_overflow=3: dramatiq gives this worker its own concurrency
# via processes/threads, so the pool only needs to satisfy one process's
# threads, not the whole worker. See SqlPoolConfig for the full reasoning.
sql_store = SqlStore(
    pool_config=SqlPoolConfig(pool_size=2, max_overflow=3),
    application_name=EMBED_CHUNKS_ACTOR,
)


class EmbedConfigError(RuntimeError):
    """A run's embedding config could not be resolved from its snapshot.

    Raised instead of falling back to a global/env-chosen provider: the vectors
    a run indexes must be produced by exactly the provider the run recorded, or
    they silently disagree with the query side and the collection is corrupt.
    An unresolvable run is a bug, so fail the message loudly and let Dramatiq
    retry/dead-letter it.
    """


# Embed config keyed by pipeline_id. The PipelineRun snapshot is immutable
# after creation, so it is read from the DB once per pipeline and reused for
# every subsequent message of that pipeline instead of re-querying each time.
_embed_config: dict[str, tuple] = {}


def _load_embed_config(pipeline_id: Optional[str]):
    """Return the run's ``(provider_type, model_type, config, collection, distance, dim)``.

    Reads the run's ``actor_configs.embed_chunks.provider`` snapshot and
    ``actor_configs.vector_store``, caching the result by ``pipeline_id`` so the
    run row is loaded from the DB only the first time a given pipeline is seen.
    The snapshot's ``(provider_type, model_type, config)`` is returned as-is —
    the provider/model-type handler (via ``get_embed_client_and_size``) owns
    turning it into a client.

    Raises ``EmbedConfigError`` if the run cannot be resolved to a provider:
    every entry point records a pipeline_id whose run carries a provider
    snapshot, so anything else is a bug rather than a case to paper over.
    """
    if pipeline_id is None:
        raise EmbedConfigError(
            "embed_chunks requires a pipeline_id: the embedding provider and "
            "target collection come from the run's recorded config."
        )

    cached = _embed_config.get(pipeline_id)
    if cached is not None:
        return cached

    try:
        run_uuid = uuid.UUID(pipeline_id)
    except (ValueError, TypeError) as exc:
        raise EmbedConfigError(f"Invalid pipeline_id {pipeline_id!r}") from exc

    run = sql_store.pipeline_runs.get(run_uuid)
    if run is None:
        raise EmbedConfigError(f"No pipeline run found for pipeline_id={pipeline_id}")

    try:
        actor_cfg = PipelineActorConfigs.model_validate(run.actor_configs)
    except Exception as exc:
        raise EmbedConfigError(
            f"Could not parse actor_configs for pipeline_id={pipeline_id}"
        ) from exc

    # Provider snapshot lives in embed_chunks.provider, not top-level. New
    # snapshots nest type-specific settings under "config"; older/flat snapshots
    # keep them at the top level — accept both, mirroring StandardEmbed.resolve().
    provider_snap = actor_cfg.embed_chunks.provider or {}
    provider_type = provider_snap.get("provider_type") or ""
    if not provider_type:
        raise EmbedConfigError(
            f"No embedding provider recorded in actor_configs.embed_chunks.provider for pipeline_id={pipeline_id}"
        )
    model_type = provider_snap.get("model_type") or "embedding"
    provider_config = provider_snap.get("config") or provider_snap

    result = (
        provider_type,
        model_type,
        provider_config,
        actor_cfg.vector_store.collection,
        similarity_to_distance(actor_cfg.vector_store.similarity),
        actor_cfg.vector_store.dimension,
    )
    _embed_config[pipeline_id] = result
    return result


@dramatiq.actor(
    queue_name=EMBED_CHUNKS_QUEUE,
    actor_name=EMBED_CHUNKS_ACTOR,
    max_retries=3,
)
def embed_chunks(
    *,
    document_id: str,
    chunk_ids: List[str],
    pipeline_id: Optional[str] = None,
) -> None:
    # Collection, embedding provider/model and similarity all come from this
    # run's recorded pipeline_run config, not global config, so the query side
    # (DB search) and the index side agree on exactly one configuration.
    provider_type, model_type, provider_config, collection, distance, recorded_dim = (
        _load_embed_config(pipeline_id)
    )

    # The client is the authority on its own vector size; the recorded dimension
    # is only what the collection was *named* for. If they disagree the
    # provider's config was edited after the run was created, so this run would
    # write vectors of one size into a collection sized for another — fail here
    # rather than let Qdrant reject the upsert with no explanation of why.
    model, model_size = get_embed_client_and_size(
        provider_type, model_type, provider_config
    )
    if recorded_dim is not None and recorded_dim != model_size:
        raise EmbedConfigError(
            f"Pipeline {pipeline_id} recorded collection {collection!r} for "
            f"{recorded_dim}-dimensional vectors, but its embedding provider "
            f"now produces {model_size}. Create a new run so the collection "
            "matches the model."
        )

    target = sql_store.crawl_targets.get_by_document_id(uuid.UUID(document_id))
    log_dir = target.log_dir if target is not None else None

    with log_to(log_dir, pipeline_id=pipeline_id):
        _embed_chunks(
            document_id=document_id,
            chunk_ids=chunk_ids,
            store=sql_store,
            vector_store=VectorStore(collection),
            model=model,
            model_size=model_size,
            distance=distance,
            pipeline_id=pipeline_id,
        )
