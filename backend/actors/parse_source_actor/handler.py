"""Dataset preparation, final stage: parse a fetched source into the canonical
normalized document.

Acquires the target (FETCHED/FILTERED → PARSING; the latter is how the
local-file XML chain re-joins this stage after ``filter_documents``), loads the
persisted ``SourceFetch``, runs it through the Dataset's parse strategy plugin
(``backend/plugins/parse_source``) to get normalized text, and in one
transaction stores the canonical Document under the Dataset (with provenance +
``text_hash``), persists links explicitly discovered by the parser plus the
Markdown-link fallback, advances to PARSED and writes the outbox event that
continues discovered-link processing.

This stage **never enqueues chunking**. Chunking, embedding and vector indexing
belong to a pipeline's indexing workflow, which is triggered separately once the
Dataset is prepared — that separation is what lets many pipelines reuse one
prepared corpus. Link extraction likewise happens here, from parser output, so
discovery never depends on a chunker.

Parser selection (explicit override vs content type) lives in the strategy —
see ``backend/plugins/parse_source/base.py`` for the plugin interface and
``registry.py`` for how the strategy is resolved.
"""

from __future__ import annotations

import logging
from typing import Optional
from urllib.parse import urljoin, urlsplit
from uuid import UUID

from backend.plugins.parse_source.registry import (
    DEFAULT_PARSE_STRATEGY,
    build_parse_strategy,
)
from backend.shared.clients.queue.logging_middleware import log_message_skipped
from backend.shared.clients.queue.pipeline_payloads import (
    ParseSourcePayload,
    ScheduleDiscoveredLinksPayload,
)
from backend.shared.clients.queue.queue_names import (
    PARSE_SOURCE_ACTOR,
    PARSE_SOURCE_QUEUE,
    SCHEDULE_DISCOVERED_LINKS_ACTOR,
    SCHEDULE_DISCOVERED_LINKS_QUEUE,
)
from backend.shared.models import (
    CrawlTargetStatus,
    DiscoveredLink,
    Document,
    OutboxEvent,
)
from backend.shared.parsers.link_extractor import LinkExtractor
from backend.shared.pipeline.url_helper import normalize_url
from backend.plugins.chunkers.chunking_config import CHUNKER_VERSION, PARSER_VERSION
from backend.shared.pipeline.actor_config import load_prep_config
from backend.shared.pipeline.hashing import sha256_hex
from backend.shared.pipeline.source_files import read_source_file, write_source_file
from backend.shared.storage.sql.sql_store import SqlStore
from backend.plugins.structured_data import (
    normalize_parsed_document,
    validate_json_size,
)
from backend.shared import config

logger = logging.getLogger(__name__)


def parse_source(
    *,
    crawl_target_id: str,
    dataset_id: Optional[str] = None,
    store: SqlStore,
) -> None:
    payload = ParseSourcePayload.from_actor_kwargs(
        crawl_target_id=crawl_target_id, dataset_id=dataset_id
    )
    target_id: UUID = payload.crawl_target_id

    target = store.crawl_targets.acquire(
        target_id=target_id,
        from_statuses=[
            CrawlTargetStatus.FETCHED,
            CrawlTargetStatus.PARSING,
            CrawlTargetStatus.FILTERED,
        ],
        to_status=CrawlTargetStatus.PARSING,
    )
    if target is None:
        log_message_skipped(
            actor_name=PARSE_SOURCE_ACTOR,
            queue_name=PARSE_SOURCE_QUEUE,
            reason="not_in_processable_state",
            extra={"crawl_target_id": str(target_id)},
        )
        return

    fetch = store.source_fetches.get_by_crawl_target(target_id)
    if fetch is None:
        # The fetch row should exist; treat its absence as transient (e.g. a
        # not-yet-visible commit) so Dramatiq retries rather than dropping work.
        store.crawl_targets.update_status(
            target_id=target_id,
            status=CrawlTargetStatus.FAILED_TRANSIENT,
            error="source fetch missing",
        )
        raise RuntimeError(f"source fetch missing for target {target_id}")

    # The parse strategy owns parser selection (explicit override vs content
    # type); an unresolvable parser yields None → SKIPPED_UNSUPPORTED.
    settings = load_prep_config(store, payload.dataset_id).parse_source
    strategy = build_parse_strategy(DEFAULT_PARSE_STRATEGY, {"parser": settings.parser})

    raw = read_source_file(fetch.raw_content_path)
    parsed_value = strategy.parse(
        raw=raw, content_type=fetch.content_type, final_url=fetch.final_url
    )
    if parsed_value is None:
        store.crawl_targets.update_status(
            target_id=target_id,
            status=CrawlTargetStatus.SKIPPED_UNSUPPORTED,
            skip_reason=f"content_type={fetch.content_type}",
        )
        return
    parsed = normalize_parsed_document(parsed_value)
    text = parsed.text
    metadata_size = validate_json_size(
        parsed.metadata,
        limit=config.PARSER_METADATA_MAX_BYTES,
        kind="metadata",
        plugin_name=parsed.parser_name or strategy.config.name,
        source=fetch.final_url,
    )
    intermediate_size = validate_json_size(
        parsed.intermediate,
        limit=config.PARSER_INTERMEDIATE_MAX_BYTES,
        kind="intermediate",
        plugin_name=parsed.parser_name or strategy.config.name,
        source=fetch.final_url,
    )
    logger.info(
        "parser output validated",
        extra={
            "parser_name": parsed.parser_name or strategy.config.name,
            "parser_output_format": parsed.output_format,
            "parser_metadata_bytes": metadata_size,
            "parser_intermediate_bytes": intermediate_size,
        },
    )

    # The canonical parsed document is a Dataset artifact, stored under the
    # owning Dataset's namespace and reused by every pipeline that indexes it.
    text_path = write_source_file(
        dataset_id=payload.dataset_id,
        source_id=str(target_id),
        kind="parsed",
        content=text,
        extension="txt",
    )

    document = Document(
        source_url=target.original_url,
        dataset_id=UUID(payload.dataset_id) if payload.dataset_id else None,
        crawl_target_id=target_id,
        language="unknown",
        normalized_url=target.normalized_url,
        final_url=fetch.final_url,
        http_status=fetch.http_status,
        content_type=fetch.content_type,
        content_hash=fetch.content_hash,
        text_hash=sha256_hex(text),
        parser_version=PARSER_VERSION,
        parser_name=parsed.parser_name or strategy.config.name,
        parser_output_format=parsed.output_format,
        parser_metadata=dict(parsed.metadata),
        parser_intermediate=parsed.intermediate,
        chunker_version=CHUNKER_VERSION,
        retrieved_at=fetch.fetched_at,
        text_path=text_path,
    )

    links_payload = ScheduleDiscoveredLinksPayload(
        crawl_target_id=target_id,
        dataset_id=payload.dataset_id,
    )

    # Discovered-link extraction is a Dataset-preparation concern. Parsers may
    # return explicit links discovered from the raw source (HTML does this so
    # readable-text cleanup cannot erase the crawl frontier); Markdown links in
    # canonical text remain the fallback for legacy/plain parsers. Neither path
    # involves a chunker, so changing chunking cannot change the source set.
    extractor = LinkExtractor()
    extracted_links = [(link.url, link.label) for link in parsed.links] + [
        (link["url"], link.get("label")) for link in extractor.extract_links(text)
    ]

    with store.unit_of_work() as uow:
        saved = uow.upsert_document(document)

        links = []
        for raw_url, label in extracted_links:
            absolute_url = urljoin(fetch.final_url, raw_url.strip())
            parsed_url = urlsplit(absolute_url)
            if parsed_url.scheme not in {"http", "https"} or not parsed_url.netloc:
                continue
            links.append(
                DiscoveredLink(
                    source_document_id=saved.id,
                    source_chunk_id=None,
                    raw_url=absolute_url,
                    normalized_url=normalize_url(absolute_url),
                    anchor_text=label,
                )
            )
        uow.upsert_discovered_links(links)

        uow.set_status(target_id, CrawlTargetStatus.PARSED, document_id=saved.id)
        # Preparation continues with discovered-link processing only. Parsing
        # never enqueues chunking: chunking belongs to a pipeline's indexing
        # workflow, which is triggered separately once the Dataset is prepared.
        uow.add_outbox(
            OutboxEvent(
                queue_name=SCHEDULE_DISCOVERED_LINKS_QUEUE,
                actor_name=SCHEDULE_DISCOVERED_LINKS_ACTOR,
                payload=links_payload.to_actor_kwargs(),
                dedup_key=f"sched_links:{target_id}",
            )
        )
