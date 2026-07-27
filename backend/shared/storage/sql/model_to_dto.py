from __future__ import annotations

from backend.shared.models import (
    Dataset,
    DatasetPreparationStatus,
    DiscoveredLink,
    DiscoveredLinkStatus,
    Document,
    DocumentChunk,
    LocalDataset,
    OutboxEvent,
    OutboxStatus,
    PipelineDocument,
    PipelineDocumentStatus,
    PipelineRun,
    Provider,
    EvaluationCase,
    EvaluationRun,
    EvaluationRunResult,
    EvaluationRunStatus,
    EvaluationSet,
    RelevanceGrade,
    RelevanceJudgment,
    Search,
    SearchQuery,
    SourceFetch,
    VariableGroup,
    WebDataset,
)
from backend.shared.storage.sql.models.pipeline_document import PipelineDocumentORM
from backend.shared.storage.sql.models.dataset import DatasetORM
from backend.shared.storage.sql.models.discovered_link import DiscoveredLinkORM
from backend.shared.storage.sql.models.document import DocumentORM
from backend.shared.storage.sql.models.chunk import DocumentChunkORM
from backend.shared.storage.sql.models.outbox_event import OutboxEventORM
from backend.shared.storage.sql.models.pipeline_run import PipelineRunORM
from backend.shared.storage.sql.models.provider import ProviderORM
from backend.shared.storage.sql.models.search import SearchORM
from backend.shared.storage.sql.models.search_query import SearchQueryORM
from backend.shared.storage.sql.models.variable_group import VariableGroupORM
from backend.shared.storage.sql.models.evaluation import (
    EvaluationCaseORM,
    EvaluationRunORM,
    EvaluationRunResultORM,
    EvaluationSetORM,
    RelevanceJudgmentORM,
)
from backend.shared.storage.sql.models.source_fetch import SourceFetchORM


def _to_document(orm: DocumentORM, include_chunks: bool = False) -> Document:
    return Document(
        id=orm.id,
        source_url=orm.source_url,
        language=orm.language,
        dataset_id=orm.dataset_id,
        crawl_target_id=orm.crawl_target_id,
        normalized_url=orm.normalized_url,
        final_url=orm.final_url,
        http_status=orm.http_status,
        content_type=orm.content_type,
        content_hash=orm.content_hash,
        text_hash=orm.text_hash,
        parser_version=orm.parser_version,
        parser_name=orm.parser_name,
        parser_output_format=orm.parser_output_format,
        parser_metadata=dict(orm.parser_metadata or {}),
        parser_intermediate=orm.parser_intermediate,
        chunker_version=orm.chunker_version,
        retrieved_at=orm.retrieved_at,
        text_path=orm.text_path,
        created_at=orm.created_at,
        chunks=[_to_chunk(chunk) for chunk in orm.chunks] if include_chunks else [],
    )


def _to_chunk(orm: DocumentChunkORM) -> DocumentChunk:
    return DocumentChunk(
        id=orm.id,
        document_id=orm.document_id,
        pipeline_id=orm.pipeline_id,
        text=orm.text,
        chunk_index=orm.chunk_index,
        chunk_type=orm.chunk_type,
        chunk_metadata=orm.chunk_metadata or {},
        start_offset=orm.start_offset,
        end_offset=orm.end_offset,
        status=orm.status,
        created_at=orm.created_at,
    )


def _to_pipeline_document(orm: PipelineDocumentORM) -> PipelineDocument:
    return PipelineDocument(
        id=orm.id,
        pipeline_id=orm.pipeline_id,
        document_id=orm.document_id,
        status=PipelineDocumentStatus(orm.status),
        error=orm.error,
        created_at=orm.created_at,
        updated_at=orm.updated_at,
        completed_at=orm.completed_at,
    )


def _to_source_fetch(orm: SourceFetchORM) -> SourceFetch:
    return SourceFetch(
        id=orm.id,
        crawl_target_id=orm.crawl_target_id,
        final_url=orm.final_url,
        http_status=orm.http_status,
        content_type=orm.content_type,
        content_hash=orm.content_hash,
        raw_content_path=orm.raw_content_path,
        redirect_chain=list(orm.redirect_chain or []),
        fetched_at=orm.fetched_at,
    )


def _to_discovered_link(orm: DiscoveredLinkORM) -> DiscoveredLink:
    return DiscoveredLink(
        id=orm.id,
        source_document_id=orm.source_document_id,
        source_chunk_id=orm.source_chunk_id,
        raw_url=orm.raw_url,
        normalized_url=orm.normalized_url,
        anchor_text=orm.anchor_text,
        context_text=orm.context_text,
        status=DiscoveredLinkStatus(orm.status),
        created_at=orm.created_at,
    )


def _to_outbox_event(orm: OutboxEventORM) -> OutboxEvent:
    return OutboxEvent(
        id=orm.id,
        queue_name=orm.queue_name,
        actor_name=orm.actor_name,
        payload=dict(orm.payload or {}),
        dedup_key=orm.dedup_key,
        status=OutboxStatus(orm.status),
        attempts=orm.attempts,
        created_at=orm.created_at,
        sent_at=orm.sent_at,
    )


def _to_pipeline_run(orm: PipelineRunORM) -> PipelineRun:
    # The provider snapshot lives inside actor_configs.embed_chunks.provider,
    # not as a top-level column; no separate provider mapping is needed.
    return PipelineRun(
        id=orm.id,
        name=orm.name,
        dataset=dict(orm.dataset or {}),
        actor_configs=dict(orm.actor_configs or {}),
        status=orm.status,
        started_at=orm.started_at,
        finished_at=orm.finished_at,
        created_at=orm.created_at,
        embeddings_scheduled=orm.embeddings_scheduled,
        embeddings_completed=orm.embeddings_completed,
    )


def _to_dataset(orm: DatasetORM) -> Dataset:
    # preparation_status may be absent on rows written before migration 031;
    # DatasetPreparationStatus's default applies via the model when None.
    prep_status = orm.preparation_status or DatasetPreparationStatus.NOT_PREPARED
    if orm.source_type == "web":
        return WebDataset(
            id=orm.id,
            name=orm.name,
            url=orm.url,
            preparation_status=DatasetPreparationStatus(prep_status),
            preparation_generation=orm.preparation_generation or 0,
            corpus_fingerprint=orm.corpus_fingerprint,
            prepared_at=orm.prepared_at,
            created_at=orm.created_at,
        )
    if orm.source_type == "local":
        return LocalDataset(
            id=orm.id,
            name=orm.name,
            paths=list(orm.paths or []),
            preparation_status=DatasetPreparationStatus(prep_status),
            preparation_generation=orm.preparation_generation or 0,
            corpus_fingerprint=orm.corpus_fingerprint,
            prepared_at=orm.prepared_at,
            created_at=orm.created_at,
        )
    raise ValueError(f"Unknown dataset source_type: {orm.source_type!r}")


def _to_search_query(orm: SearchQueryORM) -> SearchQuery:
    return SearchQuery(
        id=orm.id,
        text=orm.text,
        label=orm.label,
        is_saved=orm.is_saved,
        created_at=orm.created_at,
        updated_at=orm.updated_at,
    )


def _to_variable_group(orm: VariableGroupORM) -> VariableGroup:
    return VariableGroup(
        id=orm.id,
        name=orm.name,
        values=list(orm.values or []),
        created_at=orm.created_at,
        updated_at=orm.updated_at,
    )


def _to_search(orm: SearchORM) -> Search:
    return Search(
        id=orm.id,
        pipeline_id=orm.pipeline_id,
        query_id=orm.query_id,
        variable_group_id=orm.variable_group_id,
        rendered_text=orm.rendered_text,
        # Validated into SearchPipelineConfig by the model, tolerating rows an
        # older build wrote in the legacy flat shape.
        search_config=dict(orm.search_config or {}),
        results=list(orm.results or []),
        stages=dict(getattr(orm, "stages", None) or {}),
        created_at=orm.created_at,
    )


def _to_provider(orm: ProviderORM) -> Provider:
    return Provider(
        id=orm.id,
        name=orm.name,
        provider_type=orm.provider_type,
        model_type=orm.model_type,
        config=dict(orm.config or {}),
        created_at=orm.created_at,
    )


# --------------------------------------------------------------------------- #
# Evaluation domain                                                            #
# --------------------------------------------------------------------------- #


def _to_evaluation_set(orm: EvaluationSetORM) -> EvaluationSet:
    """Map a set row. ``corpus_state`` is deliberately left at its default:
    staleness is a comparison against the Dataset's *current* fingerprint, which
    this row alone cannot know. The service layer fills it in."""
    return EvaluationSet(
        id=orm.id,
        dataset_id=orm.dataset_id,
        name=orm.name,
        description=orm.description,
        corpus_generation=orm.corpus_generation,
        corpus_fingerprint=orm.corpus_fingerprint,
        created_at=orm.created_at,
        updated_at=orm.updated_at,
    )


def _to_evaluation_case(orm: EvaluationCaseORM) -> EvaluationCase:
    return EvaluationCase(
        id=orm.id,
        evaluation_set_id=orm.evaluation_set_id,
        query_id=orm.query_id,
        no_relevant_passage=orm.no_relevant_passage,
        notes=orm.notes,
        position=orm.position,
        created_at=orm.created_at,
    )


def _to_relevance_judgment(orm: RelevanceJudgmentORM) -> RelevanceJudgment:
    return RelevanceJudgment(
        id=orm.id,
        case_id=orm.case_id,
        document_id=orm.document_id,
        start_offset=orm.start_offset,
        end_offset=orm.end_offset,
        quote=orm.quote,
        quote_hash=orm.quote_hash,
        structural_path=orm.structural_path,
        grade=RelevanceGrade(orm.grade),
        note=orm.note,
        created_at=orm.created_at,
    )


def _to_evaluation_run(orm: EvaluationRunORM) -> EvaluationRun:
    return EvaluationRun(
        id=orm.id,
        evaluation_set_id=orm.evaluation_set_id,
        dataset_id=orm.dataset_id,
        corpus_generation=orm.corpus_generation,
        corpus_fingerprint=orm.corpus_fingerprint,
        status=EvaluationRunStatus(orm.status),
        error=orm.error,
        config=dict(orm.config or {}),
        metrics=dict(orm.metrics or {}),
        created_at=orm.created_at,
        started_at=orm.started_at,
        completed_at=orm.completed_at,
    )


def _to_evaluation_run_result(orm: EvaluationRunResultORM) -> EvaluationRunResult:
    return EvaluationRunResult(
        id=orm.id,
        run_id=orm.run_id,
        pipeline_id=orm.pipeline_id,
        pipeline_name=orm.pipeline_name,
        case_id=orm.case_id,
        query_id=orm.query_id,
        query_text=orm.query_text,
        results=list(orm.results or []),
        metrics=dict(orm.metrics or {}),
        latency_ms=orm.latency_ms,
        rerank_latency_ms=orm.rerank_latency_ms,
        result_count=orm.result_count,
        error=orm.error,
        created_at=orm.created_at,
    )
