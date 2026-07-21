"""Domain models for the retrieval-evaluation feature.

The lineage these models encode::

    Search Query
    ├── interactive Search executions
    └── Evaluation Cases

    Prepared Dataset
    └── Evaluation Set
        ├── Evaluation Cases (one Search Query each)
        │   └── Relevance Judgments (canonical document spans)
        └── Evaluation Runs
            └── per-(pipeline, case) results

Nothing here references a chunker, an embedding model, a vector index or a
chunk id. Ground truth is (document, canonical character span, grade), which is
what allows one Evaluation Set to score pipelines whose chunk boundaries differ
completely.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from enum import IntEnum, StrEnum
from typing import Optional

from pydantic import BaseModel, Field

from backend.plugins.structured_data import JsonObject


class RelevanceGrade(IntEnum):
    """Graded relevance of a ground-truth passage.

    An ``IntEnum`` because the numeric value *is* the internal mapping used by
    the graded metrics (nDCG's gain calculation), so there is exactly one
    definition of "how relevant" rather than a label plus a lookup table that
    can drift apart.

    The ordering is the only thing metrics rely on; the absolute values feed
    ``2**grade - 1`` in the nDCG gain (see ``evaluation/metrics.py``).
    """

    PARTIALLY_RELEVANT = 1
    RELEVANT = 2
    HIGHLY_RELEVANT = 3


# Wire/UI labels for the grades, kept beside the enum so the API and the
# annotation UI cannot disagree about what "2" means.
GRADE_LABELS: dict[RelevanceGrade, str] = {
    RelevanceGrade.HIGHLY_RELEVANT: "Highly relevant",
    RelevanceGrade.RELEVANT: "Relevant",
    RelevanceGrade.PARTIALLY_RELEVANT: "Partially relevant",
}


class CorpusState(StrEnum):
    """How an Evaluation Set's pinned corpus compares to the Dataset today.

    CURRENT
        The Dataset's corpus fingerprint still matches the one pinned when the
        set was annotated. Judgments are valid; runs may proceed.
    STALE
        The Dataset was prepared again and its canonical text changed. Stored
        offsets may now designate different text, so the set requires explicit
        review before it is run again.
    UNKNOWN
        No fingerprint was pinned (set created before the corpus was prepared,
        or the Dataset has never completed preparation). Treated as
        non-runnable: the safe default is to refuse rather than to silently
        score against an unverified corpus.
    """

    CURRENT = "current"
    STALE = "stale"
    UNKNOWN = "unknown"


class EvaluationRunStatus(StrEnum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"


class RelevanceJudgment(BaseModel):
    """One ground-truth passage inside a canonical parsed Dataset document.

    The span is expressed in canonical character offsets (start inclusive, end
    exclusive) into the document's parsed text — the same text the chunkers
    consume, so a retrieved chunk's ``start_offset``/``end_offset`` and this
    judgment are directly comparable without any text normalisation step.

    ``quote``/``quote_hash`` are the integrity marker: re-slicing the document
    at these offsets and re-hashing tells us whether the underlying text still
    says what the annotator selected. Offsets alone cannot detect that.
    """

    id: Optional[uuid.UUID] = None
    case_id: Optional[uuid.UUID] = None
    document_id: uuid.UUID

    start_offset: int
    end_offset: int

    quote: str
    quote_hash: str

    # Advisory structural location (heading / section id / XML path) when the
    # parser exposes stable block identifiers. Never authoritative: offsets are,
    # so evaluation stays format-independent.
    structural_path: Optional[str] = None

    grade: RelevanceGrade = RelevanceGrade.RELEVANT
    note: str = ""

    created_at: Optional[datetime] = None

    @property
    def length(self) -> int:
        """Character length of the expected passage."""
        return max(0, self.end_offset - self.start_offset)


class EvaluationCase(BaseModel):
    """One reusable Search Query plus its expected evidence in the Dataset.

    ``no_relevant_passage`` is only ever set by an explicit user assertion that
    the Dataset contains no answer. It is deliberately distinct from "has no
    judgments yet": the first is annotated ground truth, the second is unfinished
    work, and scoring them the same way would silently reward a pipeline for
    retrieving nothing.
    """

    id: Optional[uuid.UUID] = None
    evaluation_set_id: Optional[uuid.UUID] = None
    query_id: uuid.UUID

    no_relevant_passage: bool = False
    notes: str = ""
    position: int = 0

    created_at: Optional[datetime] = None

    # Hydrated by the service layer for read paths.
    query_text: str = ""
    query_label: Optional[str] = None
    judgments: list[RelevanceJudgment] = Field(default_factory=list)

    @property
    def is_annotated(self) -> bool:
        """Whether this case carries usable ground truth."""
        return self.no_relevant_passage or bool(self.judgments)


class EvaluationSet(BaseModel):
    """A reusable retrieval benchmark owned by exactly one prepared Dataset.

    ``corpus_generation``/``corpus_fingerprint`` are pinned when the set is
    created and never updated implicitly — that is what makes staleness
    detectable. Re-pinning is an explicit user action (see the evaluation
    service's ``repin_corpus``), so a Dataset re-preparation can never quietly
    move the ground truth onto different text.
    """

    id: Optional[uuid.UUID] = None
    dataset_id: uuid.UUID
    name: str
    description: str = ""

    corpus_generation: int = 0
    corpus_fingerprint: Optional[str] = None

    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    # Hydrated for read paths.
    dataset_name: str = ""
    case_count: int = 0
    annotated_case_count: int = 0
    judgment_count: int = 0
    corpus_state: CorpusState = CorpusState.UNKNOWN


class EvaluationRunResult(BaseModel):
    """One (run, pipeline, case) outcome, with per-result match explanations.

    ``pipeline_id`` intentionally has no foreign key: a completed run is a
    historical record, and deleting the pipeline it scored must not delete the
    evidence of how it scored. ``pipeline_name`` preserves the label.
    """

    id: Optional[uuid.UUID] = None
    run_id: Optional[uuid.UUID] = None

    pipeline_id: uuid.UUID
    pipeline_name: str = ""

    case_id: Optional[uuid.UUID] = None
    query_id: Optional[uuid.UUID] = None
    query_text: str = ""

    # Retrieved hits in rank order; each carries its matching decision.
    results: list[JsonObject] = Field(default_factory=list)
    metrics: JsonObject = Field(default_factory=dict)

    latency_ms: Optional[float] = None
    rerank_latency_ms: Optional[float] = None
    result_count: int = 0
    error: Optional[str] = None

    created_at: Optional[datetime] = None


class EvaluationRun(BaseModel):
    """One execution of an Evaluation Set against one or more pipelines.

    ``config`` is an immutable execution snapshot (selected pipelines, retrieval
    method, top-K, fusion, reranking, matching policy). Together with the pinned
    corpus provenance it is what lets a completed run stay reproducible and
    inspectable after the pipelines, queries or set have all moved on.
    """

    id: Optional[uuid.UUID] = None
    evaluation_set_id: uuid.UUID
    dataset_id: uuid.UUID

    corpus_generation: int = 0
    corpus_fingerprint: Optional[str] = None

    status: EvaluationRunStatus = EvaluationRunStatus.PENDING
    error: Optional[str] = None

    config: JsonObject = Field(default_factory=dict)
    metrics: JsonObject = Field(default_factory=dict)

    created_at: Optional[datetime] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None

    # Hydrated for read paths.
    results: list[EvaluationRunResult] = Field(default_factory=list)
