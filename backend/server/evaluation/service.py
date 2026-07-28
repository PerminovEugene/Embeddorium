"""Annotation and lifecycle logic for Evaluation Sets.

This module owns the *rules*: what may be annotated, what makes a set stale,
what may be deleted, and which pipelines are allowed to score a set. Evaluation
*execution* lives in ``runner.py`` and metric maths in ``metrics.py``, so each
responsibility stays independently testable.

Every guard here exists because the alternative silently produces wrong
benchmarks rather than a visible error.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Optional

from backend.server.common import PageParams
from backend.server.evaluation.corpus import (
    check_judgments,
    compute_corpus_fingerprint,
    corpus_state,
    hash_text,
    read_document_text,
)
from backend.shared.models import (
    CorpusState,
    EvaluationCase,
    EvaluationSet,
    RelevanceGrade,
    RelevanceJudgment,
    SearchQuery,
)
from backend.shared.storage.sql.sql_store import SqlStore


class EvaluationError(Exception):
    """A rule violation the API surfaces to the user.

    ``status`` maps to the HTTP code the router raises: 404 for missing things,
    409 for conflicts (stale corpus, referenced entity), 400 for bad input.
    """

    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.status = status


# --------------------------------------------------------------------------- #
# Sets                                                                         #
# --------------------------------------------------------------------------- #


def create_set(
    store: SqlStore, *, dataset_id: uuid.UUID, name: str, description: str = ""
) -> EvaluationSet:
    """Create a set bound to one prepared Dataset, pinning its corpus identity.

    The corpus is pinned at creation rather than at first annotation because the
    user chooses the Dataset once, up front — that is the whole point of binding
    a set to a Dataset instead of asking for it per query.
    """
    dataset = store.datasets.get(dataset_id)
    if dataset is None:
        raise EvaluationError("Dataset not found", status=404)

    fingerprint = compute_corpus_fingerprint(store, dataset_id)
    created = store.evaluation.create_set(
        EvaluationSet(
            dataset_id=dataset_id,
            name=name,
            description=description,
            corpus_generation=getattr(dataset, "preparation_generation", 0),
            corpus_fingerprint=fingerprint,
        )
    )
    return hydrate_set(store, created)


def hydrate_set(store: SqlStore, evaluation_set: EvaluationSet) -> EvaluationSet:
    """Fill in the derived read-only fields: dataset name, progress, staleness."""
    dataset = store.datasets.get(evaluation_set.dataset_id)
    cases = store.evaluation.list_cases(evaluation_set.id)
    judgment_counts = store.evaluation.count_judgments_by_case(evaluation_set.id)

    evaluation_set.dataset_name = dataset.name if dataset else ""
    evaluation_set.case_count = len(cases)
    evaluation_set.annotated_case_count = sum(
        1
        for case in cases
        if case.no_relevant_passage or judgment_counts.get(case.id, 0) > 0
    )
    evaluation_set.judgment_count = sum(judgment_counts.values())
    evaluation_set.corpus_state = corpus_state(
        evaluation_set, compute_corpus_fingerprint(store, evaluation_set.dataset_id)
    )
    return evaluation_set


def page_sets(
    store: SqlStore, params: PageParams, *, dataset_id: uuid.UUID | None = None
) -> tuple[list[EvaluationSet], int]:
    """One page of evaluation sets, each hydrated with its cases and judgments."""
    sets, total = store.evaluation.page_sets(
        limit=params.limit,
        offset=params.offset,
        q=params.q,
        sort=params.sort,
        descending=params.descending,
        dataset_id=dataset_id,
    )
    return [hydrate_set(store, s) for s in sets], total


def get_set(store: SqlStore, set_id: uuid.UUID) -> EvaluationSet:
    evaluation_set = store.evaluation.get_set(set_id)
    if evaluation_set is None:
        raise EvaluationError("Evaluation set not found", status=404)
    return hydrate_set(store, evaluation_set)


def duplicate_set(
    store: SqlStore, set_id: uuid.UUID, *, name: str | None = None
) -> EvaluationSet:
    """Copy a set with all its cases and judgments.

    The copy re-pins to the corpus as it is *now*, not to the source set's
    (possibly stale) pin: a duplicate is a fresh benchmark, and inheriting a
    stale pin would carry the staleness forward invisibly. Judgments are copied
    verbatim, so if the corpus did move the copy is immediately reported stale
    and the user is prompted to review — which is the honest outcome.
    """
    source = store.evaluation.get_set(set_id)
    if source is None:
        raise EvaluationError("Evaluation set not found", status=404)

    dataset = store.datasets.get(source.dataset_id)
    copy = store.evaluation.create_set(
        EvaluationSet(
            dataset_id=source.dataset_id,
            name=name or f"{source.name} (copy)",
            description=source.description,
            corpus_generation=getattr(dataset, "preparation_generation", 0),
            corpus_fingerprint=compute_corpus_fingerprint(store, source.dataset_id),
        )
    )

    for case in store.evaluation.list_cases(set_id):
        new_case = store.evaluation.create_case(
            EvaluationCase(
                evaluation_set_id=copy.id,
                query_id=case.query_id,
                no_relevant_passage=case.no_relevant_passage,
                notes=case.notes,
                position=case.position,
            )
        )
        for judgment in store.evaluation.list_judgments_for_case(case.id):
            store.evaluation.create_judgment(
                RelevanceJudgment(
                    case_id=new_case.id,
                    document_id=judgment.document_id,
                    start_offset=judgment.start_offset,
                    end_offset=judgment.end_offset,
                    quote=judgment.quote,
                    quote_hash=judgment.quote_hash,
                    structural_path=judgment.structural_path,
                    grade=judgment.grade,
                    note=judgment.note,
                )
            )

    return hydrate_set(store, copy)


def delete_set(store: SqlStore, set_id: uuid.UUID, *, force: bool = False) -> None:
    """Delete a set. Refuses when completed runs reference it unless forced.

    Completed Evaluation Runs are historical evidence, and deleting the set
    cascades them away. That is a real loss, so it requires an explicit
    confirmation rather than happening as a side effect of tidying up.
    """
    evaluation_set = store.evaluation.get_set(set_id)
    if evaluation_set is None:
        raise EvaluationError("Evaluation set not found", status=404)

    run_count = store.evaluation.count_runs_for_set(set_id)
    if run_count and not force:
        raise EvaluationError(
            f"This set has {run_count} evaluation run(s). Deleting it also deletes their results. Confirm to proceed.",
            status=409,
        )
    store.evaluation.delete_set(set_id)


def repin_corpus(store: SqlStore, set_id: uuid.UUID) -> EvaluationSet:
    """Accept the current corpus as this set's reference, after review.

    Deliberately an explicit user action. Re-pinning declares "I have reviewed
    these judgments against the new corpus and they are correct" — if it
    happened automatically on re-preparation, stale ground truth would silently
    become authoritative again, which is the exact failure this feature exists
    to prevent.
    """
    evaluation_set = store.evaluation.get_set(set_id)
    if evaluation_set is None:
        raise EvaluationError("Evaluation set not found", status=404)

    dataset = store.datasets.get(evaluation_set.dataset_id)
    updated = store.evaluation.update_set(
        set_id,
        corpus_generation=getattr(dataset, "preparation_generation", 0),
        corpus_fingerprint=compute_corpus_fingerprint(store, evaluation_set.dataset_id),
    )
    return hydrate_set(store, updated)


@dataclass
class StalenessReport:
    """Everything the review UI needs to decide what to do about drift."""

    corpus_state: CorpusState
    pinned_fingerprint: Optional[str]
    current_fingerprint: Optional[str]
    stale_judgments: list[dict]
    total_judgments: int

    @property
    def is_runnable(self) -> bool:
        """Whether an Evaluation Run may proceed.

        A stale corpus alone does not block: if the fingerprint moved but every
        individual judgment still re-slices to identical text (documents added
        elsewhere in the corpus, say), the ground truth is intact and refusing
        would be needless friction. What blocks is an actually-broken judgment.
        """
        return not self.stale_judgments


def staleness_report(store: SqlStore, set_id: uuid.UUID) -> StalenessReport:
    """Check a set's corpus pin *and* every judgment's quote hash."""
    evaluation_set = store.evaluation.get_set(set_id)
    if evaluation_set is None:
        raise EvaluationError("Evaluation set not found", status=404)

    current = compute_corpus_fingerprint(store, evaluation_set.dataset_id)
    judgments = store.evaluation.list_judgments_for_set(set_id)
    health = check_judgments(store, judgments)

    stale = [
        {
            "judgmentId": entry.judgment_id,
            "reason": entry.reason,
            "currentText": entry.current_text,
        }
        for entry in health.values()
        if entry.stale
    ]
    return StalenessReport(
        corpus_state=corpus_state(evaluation_set, current),
        pinned_fingerprint=evaluation_set.corpus_fingerprint,
        current_fingerprint=current,
        stale_judgments=stale,
        total_judgments=len(judgments),
    )


# --------------------------------------------------------------------------- #
# Cases                                                                        #
# --------------------------------------------------------------------------- #


def add_case(
    store: SqlStore,
    set_id: uuid.UUID,
    *,
    query_id: uuid.UUID | None = None,
    query_text: str | None = None,
    query_label: str | None = None,
    notes: str = "",
) -> EvaluationCase:
    """Add a case, either referencing an existing query or creating one inline.

    Creating inline still produces a real, saved ``SearchQuery`` — never a
    private copy of the text on the case. That is what keeps the same query
    usable in interactive search and Search Comparison afterwards.
    """
    evaluation_set = store.evaluation.get_set(set_id)
    if evaluation_set is None:
        raise EvaluationError("Evaluation set not found", status=404)

    if query_id is None:
        if not (query_text or "").strip():
            raise EvaluationError("A query id or query text is required")
        existing = store.search_queries.find_saved_by_text(query_text)
        query = existing or store.search_queries.create(
            SearchQuery(text=query_text, label=query_label, is_saved=True)
        )
        query_id = query.id
    else:
        query = store.search_queries.get(query_id)
        if query is None:
            raise EvaluationError("Search query not found", status=404)
        # A query reached through an Evaluation Case becomes part of a reusable
        # benchmark, so promote an ad-hoc row to saved. Otherwise a case could
        # reference a query the user can never find again in the picker.
        if not query.is_saved:
            query.is_saved = True
            store.search_queries.update(query_id, query)

    existing_cases = store.evaluation.list_cases(set_id)
    if any(case.query_id == query_id for case in existing_cases):
        raise EvaluationError("This query is already in the evaluation set", status=409)

    created = store.evaluation.create_case(
        EvaluationCase(
            evaluation_set_id=set_id,
            query_id=query_id,
            notes=notes,
            position=len(existing_cases),
        )
    )
    return hydrate_case(store, created)


def hydrate_case(store: SqlStore, case: EvaluationCase) -> EvaluationCase:
    """Attach the case's query text/label and its judgments."""
    query = store.search_queries.get(case.query_id)
    case.query_text = query.text if query else ""
    case.query_label = query.label if query else None
    case.judgments = store.evaluation.list_judgments_for_case(case.id)
    return case


def list_cases(store: SqlStore, set_id: uuid.UUID) -> list[EvaluationCase]:
    """All cases in a set, hydrated, with N+1 queries avoided."""
    cases = store.evaluation.list_cases(set_id)
    if not cases:
        return []

    queries = {
        q.id: q for q in store.search_queries.get_many([c.query_id for c in cases])
    }
    judgments = store.evaluation.list_judgments_for_set(set_id)
    by_case: dict[uuid.UUID, list[RelevanceJudgment]] = {}
    for judgment in judgments:
        by_case.setdefault(judgment.case_id, []).append(judgment)

    for case in cases:
        query = queries.get(case.query_id)
        case.query_text = query.text if query else ""
        case.query_label = query.label if query else None
        case.judgments = by_case.get(case.id, [])
    return cases


def update_case(
    store: SqlStore,
    case_id: uuid.UUID,
    *,
    no_relevant_passage: bool | None = None,
    notes: str | None = None,
) -> EvaluationCase:
    case = store.evaluation.get_case(case_id)
    if case is None:
        raise EvaluationError("Evaluation case not found", status=404)

    if no_relevant_passage:
        # "No answer in this corpus" and "here are the relevant passages" are
        # contradictory assertions; storing both would make the case
        # uninterpretable at scoring time.
        if store.evaluation.list_judgments_for_case(case_id):
            raise EvaluationError(
                "Remove the marked passages before declaring this query has no answer in the dataset",
                status=409,
            )

    updated = store.evaluation.update_case(
        case_id, no_relevant_passage=no_relevant_passage, notes=notes
    )
    return hydrate_case(store, updated)


def delete_case(store: SqlStore, case_id: uuid.UUID) -> None:
    if not store.evaluation.delete_case(case_id):
        raise EvaluationError("Evaluation case not found", status=404)


# --------------------------------------------------------------------------- #
# Judgments                                                                    #
# --------------------------------------------------------------------------- #


def add_judgment(
    store: SqlStore,
    case_id: uuid.UUID,
    *,
    document_id: uuid.UUID,
    start_offset: int,
    end_offset: int,
    grade: int = int(RelevanceGrade.RELEVANT),
    note: str = "",
    structural_path: str | None = None,
    expected_quote: str | None = None,
) -> RelevanceJudgment:
    """Record one ground-truth passage from canonical character offsets.

    The quote is re-read from the canonical document server-side rather than
    trusted from the client. That is deliberate: it makes the server's text the
    single authority, and it turns any browser-side offset bug (a transformed
    string, a normalisation mismatch, a virtualised viewer reporting window-
    relative offsets) into an immediate, visible error at annotation time —
    rather than a judgment that silently points at the wrong text and quietly
    corrupts every future benchmark.

    ``expected_quote``, when the client sends what the user selected, is
    compared against the canonical slice and a mismatch is rejected outright.
    """
    case = store.evaluation.get_case(case_id)
    if case is None:
        raise EvaluationError("Evaluation case not found", status=404)

    evaluation_set = store.evaluation.get_set(case.evaluation_set_id)
    if evaluation_set is None:
        raise EvaluationError("Evaluation set not found", status=404)

    if case.no_relevant_passage:
        raise EvaluationError(
            "This case is marked as having no answer in the dataset; clear that before marking passages",
            status=409,
        )

    document = store.documents.get(document_id)
    if document is None:
        raise EvaluationError("Document not found", status=404)
    # The corpus boundary is a hard rule: a judgment in another Dataset's
    # document would make the set span several corpora and its offsets
    # meaningless against the pipelines it scores.
    if document.dataset_id != evaluation_set.dataset_id:
        raise EvaluationError(
            "That document belongs to a different dataset", status=409
        )

    if start_offset < 0 or end_offset <= start_offset:
        raise EvaluationError("Invalid selection range")

    text = read_document_text(document)
    if end_offset > len(text):
        raise EvaluationError(
            f"Selection ends at {end_offset} but the document is only {len(text)} characters"
        )

    quote = text[start_offset:end_offset]
    if not quote.strip():
        raise EvaluationError("The selected passage is empty")

    if expected_quote is not None and expected_quote != quote:
        raise EvaluationError(
            "The selected text does not match the document at those offsets. "
            "This usually means the viewer transformed the text before "
            "measuring the selection.",
            status=409,
        )

    try:
        grade_value = RelevanceGrade(grade)
    except ValueError:
        raise EvaluationError(
            "Grade must be 1 (partially relevant), 2 (relevant) or 3 (highly relevant)"
        )

    # Duplicate spans are rejected in the service as well as by the unique
    # index, so the user gets a clear message instead of an integrity error.
    for existing in store.evaluation.list_judgments_for_case(case_id):
        if (
            existing.document_id == document_id
            and existing.start_offset == start_offset
            and existing.end_offset == end_offset
        ):
            raise EvaluationError(
                "That passage is already marked for this query", status=409
            )

    return store.evaluation.create_judgment(
        RelevanceJudgment(
            case_id=case_id,
            document_id=document_id,
            start_offset=start_offset,
            end_offset=end_offset,
            quote=quote,
            quote_hash=hash_text(quote),
            structural_path=structural_path,
            grade=grade_value,
            note=note,
        )
    )


def update_judgment(
    store: SqlStore,
    judgment_id: uuid.UUID,
    *,
    grade: int | None = None,
    note: str | None = None,
) -> RelevanceJudgment:
    if grade is not None:
        try:
            RelevanceGrade(grade)
        except ValueError:
            raise EvaluationError("Invalid relevance grade")
    updated = store.evaluation.update_judgment(judgment_id, grade=grade, note=note)
    if updated is None:
        raise EvaluationError("Judgment not found", status=404)
    return updated


def delete_judgment(store: SqlStore, judgment_id: uuid.UUID) -> None:
    if not store.evaluation.delete_judgment(judgment_id):
        raise EvaluationError("Judgment not found", status=404)


# --------------------------------------------------------------------------- #
# Search queries                                                               #
# --------------------------------------------------------------------------- #


def delete_query(store: SqlStore, query_id: uuid.UUID) -> None:
    """Delete a Search Query, refusing when an Evaluation Case still needs it.

    Search *executions* are explicitly not a blocker — they keep their own
    ``rendered_text`` snapshot and stay fully inspectable with a null
    ``query_id``.
    Evaluation Cases are, because a case without its query cannot be run or
    understood.
    """
    query = store.search_queries.get(query_id)
    if query is None:
        raise EvaluationError("Search query not found", status=404)

    case_count, _ = store.search_queries.reference_counts(query_id)
    if case_count:
        raise EvaluationError(
            f"This query is used by {case_count} evaluation case(s). Remove those cases first.",
            status=409,
        )
    store.search_queries.delete(query_id)
