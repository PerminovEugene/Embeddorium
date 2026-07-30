from backend.shared.models.document import Document
from backend.shared.models.document_chunk import DocumentChunk
from backend.shared.models.crawl_target import (
    CrawlTarget,
    CrawlTargetStatus,
    PreparationOutcome,
    preparation_outcome,
)
from backend.shared.models.dataset import (
    CorpusPurgeCounts,
    Dataset,
    DatasetPreparationStatus,
    INDEXABLE_PREPARATION_STATUSES,
    LocalDataset,
    WebDataset,
)
from backend.shared.models.pipeline_document import (
    PipelineDocument,
    PipelineDocumentStatus,
)
from backend.shared.models.source_fetch import SourceFetch
from backend.shared.models.discovered_link import DiscoveredLink, DiscoveredLinkStatus
from backend.shared.models.outbox_event import OutboxEvent, OutboxStatus
from backend.shared.models.pipeline_run import (
    ChunkDocumentSettings,
    EmbedChunksSettings,
    PipelineActorConfigs,
    PipelineRun,
    ScheduleEmbeddingsSettings,
    VectorStoreSettings,
)
from backend.shared.models.dataset_prep_config import (
    DatasetPreparationConfig,
    FetchSourceSettings,
    FilterDocumentsSettings,
    ParseSourceSettings,
    ScheduleDiscoveredLinksSettings,
    ValidateSourceSettings,
)
from backend.shared.models.provider import (
    ModelType,
    Provider,
)
from backend.shared.models.search import Search
from backend.shared.models.search_config import (
    SearchConfigError,
    SearchPipelineConfig,
    coerce_config,
    parse_config,
)
from backend.shared.models.search_query import SearchQuery
from backend.shared.models.template import (
    TemplateError,
    is_template,
    placeholder_indices,
    render_template,
    template_arity,
)
from backend.shared.models.variable_group import VariableGroup, default_group_name
from backend.shared.models.evaluation import (
    GRADE_LABELS,
    CorpusState,
    EvaluationCase,
    EvaluationRun,
    EvaluationRunResult,
    EvaluationRunStatus,
    EvaluationSet,
    RelevanceGrade,
    RelevanceJudgment,
)

# Resolve forward references created by TYPE_CHECKING guards
Document.model_rebuild()
DocumentChunk.model_rebuild()

__all__ = [
    "Document",
    "DocumentChunk",
    "CrawlTarget",
    "CrawlTargetStatus",
    "PreparationOutcome",
    "preparation_outcome",
    "CorpusPurgeCounts",
    "Dataset",
    "WebDataset",
    "LocalDataset",
    "DatasetPreparationStatus",
    "INDEXABLE_PREPARATION_STATUSES",
    "DatasetPreparationConfig",
    "PipelineDocument",
    "PipelineDocumentStatus",
    "SourceFetch",
    "DiscoveredLink",
    "DiscoveredLinkStatus",
    "OutboxEvent",
    "OutboxStatus",
    "PipelineRun",
    "PipelineActorConfigs",
    "ChunkDocumentSettings",
    "EmbedChunksSettings",
    "VectorStoreSettings",
    "ParseSourceSettings",
    "ScheduleEmbeddingsSettings",
    "ValidateSourceSettings",
    "FetchSourceSettings",
    "ScheduleDiscoveredLinksSettings",
    "FilterDocumentsSettings",
    "Provider",
    "ModelType",
    "Search",
    "SearchConfigError",
    "SearchPipelineConfig",
    "SearchQuery",
    "TemplateError",
    "VariableGroup",
    "coerce_config",
    "default_group_name",
    "is_template",
    "parse_config",
    "placeholder_indices",
    "render_template",
    "template_arity",
    "EvaluationSet",
    "EvaluationCase",
    "RelevanceJudgment",
    "RelevanceGrade",
    "GRADE_LABELS",
    "CorpusState",
    "EvaluationRun",
    "EvaluationRunStatus",
    "EvaluationRunResult",
]
