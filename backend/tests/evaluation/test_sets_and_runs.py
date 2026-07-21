"""Tests for Evaluation Set ownership, staleness, and run execution.

The run tests stub ``search_db`` rather than a vector store, which is the point:
they assert that evaluation goes *through* the production search entry point,
so a future refactor that quietly forked a second retrieval path would fail here.
"""

from __future__ import annotations

import asyncio
import uuid

import pytest

from backend.server.evaluation import runner, service
from backend.server.evaluation.matching import MatchPolicy
from backend.shared.models import (
    CorpusState,
    DocumentChunk,
    PipelineRun,
    RelevanceGrade,
    SearchQuery,
    WebDataset,
)

TEXT = (
    "Widgets are described here. "  # 0-28
    "A widget is a small device used for testing. "  # 28-72
    "Unrelated filler content follows for a while. "
    "Sprockets are entirely different things."
)
PASSAGE = "A widget is a small device used for testing."


@pytest.fixture
def prepared(store, dataset, document_factory):
    """A set with one annotated case over one document."""
    document = document_factory(TEXT, dataset_id=dataset.id)
    evaluation_set = service.create_set(store, dataset_id=dataset.id, name="bench")
    case = service.add_case(store, evaluation_set.id, query_text="what is a widget?")

    start = TEXT.index(PASSAGE)
    judgment = service.add_judgment(
        store,
        case.id,
        document_id=document.id,
        start_offset=start,
        end_offset=start + len(PASSAGE),
        grade=int(RelevanceGrade.HIGHLY_RELEVANT),
    )
    return evaluation_set, case, document, judgment


def _pipeline(store, dataset_id, name="pipeline-a"):
    run = PipelineRun(
        id=uuid.uuid4(),
        name=name,
        dataset={"id": str(dataset_id), "name": "docs", "source_type": "web"},
        actor_configs={},
        status="completed",
    )
    return store.pipeline_runs.add(run)


def _chunk(store, document_id, start, end, text="chunk"):
    chunk = DocumentChunk(
        id=uuid.uuid4(),
        document_id=document_id,
        text=text,
        chunk_index=0,
        start_offset=start,
        end_offset=end,
    )
    return store.chunks.add(chunk)


# --------------------------------------------------------------- set ownership


def test_evaluation_set_belongs_to_one_prepared_dataset_corpus(
    store, dataset, prepared
):
    """Requirement 3."""
    evaluation_set, _, _, _ = prepared
    assert evaluation_set.dataset_id == dataset.id
    # The corpus is pinned at creation, not left to drift.
    assert evaluation_set.corpus_fingerprint
    assert evaluation_set.corpus_state is CorpusState.CURRENT


def test_evaluation_case_references_a_reusable_search_query(store, prepared):
    """Requirement 4: the case points at a SearchQuery, not private text."""
    _, case, _, _ = prepared
    query = store.search_queries.get(case.query_id)
    assert query is not None
    assert query.text == "what is a widget?"
    # Reaching a query through a case makes it part of a reusable benchmark.
    assert query.is_saved is True


def test_the_same_query_can_appear_in_history_and_an_evaluation_set(store, prepared):
    """Requirement 5."""
    from backend.shared.models import Search

    _, case, _, _ = prepared
    store.searches.create(
        Search(
            pipeline_id=uuid.uuid4(),
            query_id=case.query_id,
            query_text="what is a widget?",
        )
    )

    cases, executions = store.search_queries.reference_counts(case.query_id)
    assert cases == 1
    assert executions == 1


def test_duplicating_a_set_copies_cases_and_judgments(store, prepared):
    evaluation_set, _, _, _ = prepared
    copy = service.duplicate_set(store, evaluation_set.id)

    assert copy.id != evaluation_set.id
    assert copy.case_count == 1
    assert copy.judgment_count == 1


# ------------------------------------------------------------------- staleness


def test_repreparing_the_dataset_marks_judgments_stale(
    store, dataset, prepared, document_factory
):
    """Requirement 20: changed canonical text must not be silently reused."""
    evaluation_set, _, document, _ = prepared

    # Simulate a re-preparation that rewrote the document's canonical text. The
    # replacement is deliberately the *same length* as the original, so the
    # stored offsets still resolve and only the quote hash can detect the drift.
    # This is the dangerous case: offsets that silently designate different text.
    import backend.shared.pipeline.source_files as source_files

    rewritten = "X" * len(TEXT)
    source_files.write_source_file(
        dataset_id=str(dataset.id),
        source_id=str(document.id),
        kind="parsed",
        content=rewritten,
        extension="txt",
    )

    report = service.staleness_report(store, evaluation_set.id)
    assert report.corpus_state is CorpusState.STALE
    assert len(report.stale_judgments) == 1
    assert not report.is_runnable
    assert "changed since annotation" in report.stale_judgments[0]["reason"]
    # The review UI is shown what the offsets resolve to now.
    assert report.stale_judgments[0]["currentText"] == "X" * len(PASSAGE)


def test_a_truncated_document_is_also_detected(store, dataset, prepared):
    """The other stale shape: offsets that no longer resolve at all."""
    evaluation_set, _, document, _ = prepared
    import backend.shared.pipeline.source_files as source_files

    source_files.write_source_file(
        dataset_id=str(dataset.id),
        source_id=str(document.id),
        kind="parsed",
        content="tiny",
        extension="txt",
    )

    report = service.staleness_report(store, evaluation_set.id)
    assert not report.is_runnable
    assert "shorter" in report.stale_judgments[0]["reason"]


def test_repreparation_producing_identical_text_is_not_stale(
    store, dataset, prepared, document_factory
):
    """An unchanged corpus must never force pointless re-annotation."""
    evaluation_set, _, document, _ = prepared
    import backend.shared.pipeline.source_files as source_files

    source_files.write_source_file(
        dataset_id=str(dataset.id),
        source_id=str(document.id),
        kind="parsed",
        content=TEXT,
        extension="txt",
    )

    report = service.staleness_report(store, evaluation_set.id)
    assert report.corpus_state is CorpusState.CURRENT
    assert report.is_runnable


def test_deleting_the_annotated_document_is_detected(store, prepared):
    evaluation_set, _, document, _ = prepared
    store.documents.rows.pop(document.id)

    report = service.staleness_report(store, evaluation_set.id)
    assert not report.is_runnable
    assert "no longer exists" in report.stale_judgments[0]["reason"]


def test_repin_accepts_the_current_corpus_after_review(store, dataset, prepared):
    evaluation_set, _, document, _ = prepared
    import backend.shared.pipeline.source_files as source_files

    source_files.write_source_file(
        dataset_id=str(dataset.id),
        source_id=str(document.id),
        kind="parsed",
        content=TEXT + " Extra appended sentence.",
        extension="txt",
    )
    assert service.get_set(store, evaluation_set.id).corpus_state is CorpusState.STALE

    repinned = service.repin_corpus(store, evaluation_set.id)
    assert repinned.corpus_state is CorpusState.CURRENT


# ------------------------------------------------------------ pipeline gating


def test_two_pipelines_from_the_same_dataset_can_be_evaluated_together(store, dataset):
    """Requirement 18."""
    first = _pipeline(store, dataset.id, "a")
    second = _pipeline(store, dataset.id, "b")

    selections = runner.validate_pipelines(store, dataset.id, [first.id, second.id])
    assert [s.name for s in selections] == ["a", "b"]


def test_a_pipeline_from_another_dataset_is_rejected(store, dataset):
    """Requirement 19."""
    other = store.datasets.add(
        WebDataset(id=uuid.uuid4(), name="other", url="https://other.test")
    )
    foreign = _pipeline(store, other.id, "foreign")

    with pytest.raises(service.EvaluationError) as exc:
        runner.validate_pipelines(store, dataset.id, [foreign.id])
    assert exc.value.status == 409
    assert "different dataset" in exc.value.message


# ----------------------------------------------------------------- execution


def _stub_search(monkeypatch, hits, *, record=None):
    """Replace the production search entry point, recording how it was called."""

    async def fake_search_db(store_sql, qdrant, request):
        if record is not None:
            record.append(request)
        return {"status": "success", "results": hits}

    monkeypatch.setattr(runner, "search_db", fake_search_db)


def test_evaluation_uses_the_same_retrieval_path_as_interactive_search(
    store, dataset, prepared, monkeypatch
):
    """Requirement 25: the run must go through ``search_db``, not a private
    retrieval stack, and must hand it a normal SearchRequest."""
    evaluation_set, case, document, judgment = prepared
    pipeline = _pipeline(store, dataset.id)
    chunk = _chunk(store, document.id, judgment.start_offset, judgment.end_offset)

    captured: list = []
    _stub_search(
        monkeypatch,
        [{"chunkId": str(chunk.id), "score": 0.9, "chunkText": PASSAGE}],
        record=captured,
    )

    run = asyncio.run(
        runner.execute_run(
            store,
            qdrant=None,
            set_id=evaluation_set.id,
            pipeline_ids=[pipeline.id],
            search_config={"topK": 10, "searchMethod": "semantic"},
        )
    )

    assert len(captured) == 1
    request = captured[0]
    # The pipeline is passed as the standard runId, and the query as a normal
    # source input carrying its reusable query identity.
    assert request.configuration["runId"] == str(pipeline.id)
    assert request.configuration["searchMethod"] == "semantic"
    assert request.source.inputs[0].text == "what is a widget?"
    assert request.source.inputs[0].query_id == case.query_id

    assert run.status == "completed"
    assert run.metrics[str(pipeline.id)]["hitRate@10"] == 1.0


def test_run_matches_differently_chunked_pipelines_against_one_judgment(
    store, dataset, prepared, monkeypatch
):
    """Requirement 11 end-to-end: two pipelines whose chunk boundaries differ
    both score against the same ground-truth span."""
    evaluation_set, _, document, judgment = prepared
    coarse_pipeline = _pipeline(store, dataset.id, "coarse")
    fine_pipeline = _pipeline(store, dataset.id, "fine")

    # A big chunk covering the whole document, and a tight one around the answer.
    coarse_chunk = _chunk(store, document.id, 0, len(TEXT))
    fine_chunk = _chunk(store, document.id, judgment.start_offset, judgment.end_offset)

    def hits_for(request):
        chunk = (
            coarse_chunk
            if request.configuration["runId"] == str(coarse_pipeline.id)
            else fine_chunk
        )
        return [{"chunkId": str(chunk.id), "score": 0.9, "chunkText": PASSAGE}]

    async def fake_search_db(store_sql, qdrant, request):
        return {"status": "success", "results": hits_for(request)}

    monkeypatch.setattr(runner, "search_db", fake_search_db)

    run = asyncio.run(
        runner.execute_run(
            store,
            qdrant=None,
            set_id=evaluation_set.id,
            pipeline_ids=[coarse_pipeline.id, fine_pipeline.id],
            search_config={"topK": 10},
        )
    )

    for pipeline in (coarse_pipeline, fine_pipeline):
        assert run.metrics[str(pipeline.id)]["hitRate@10"] == 1.0
        assert run.metrics[str(pipeline.id)]["recall@10"] == 1.0


def test_run_is_blocked_when_judgments_are_stale(store, dataset, prepared, monkeypatch):
    """Silently scoring invalid ground truth is the worst possible outcome."""
    evaluation_set, _, document, _ = prepared
    pipeline = _pipeline(store, dataset.id)
    _stub_search(monkeypatch, [])

    import backend.shared.pipeline.source_files as source_files

    source_files.write_source_file(
        dataset_id=str(dataset.id),
        source_id=str(document.id),
        kind="parsed",
        content="totally different",
        extension="txt",
    )

    with pytest.raises(service.EvaluationError) as exc:
        asyncio.run(
            runner.execute_run(
                store,
                qdrant=None,
                set_id=evaluation_set.id,
                pipeline_ids=[pipeline.id],
                search_config={},
            )
        )
    assert exc.value.status == 409
    assert "Review them" in exc.value.message


def test_completed_run_snapshots_enough_to_reproduce_it(
    store, dataset, prepared, monkeypatch
):
    """Requirement 21."""
    evaluation_set, _, document, judgment = prepared
    pipeline = _pipeline(store, dataset.id, "snapshot-pipeline")
    chunk = _chunk(store, document.id, judgment.start_offset, judgment.end_offset)
    _stub_search(monkeypatch, [{"chunkId": str(chunk.id), "score": 0.7}])

    run = asyncio.run(
        runner.execute_run(
            store,
            qdrant=None,
            set_id=evaluation_set.id,
            pipeline_ids=[pipeline.id],
            search_config={"topK": 5, "searchMethod": "hybrid"},
            policy=MatchPolicy(min_coverage=0.75),
        )
    )

    config = run.config
    assert config["pipelines"] == [
        {"id": str(pipeline.id), "name": "snapshot-pipeline"}
    ]
    assert config["searchConfig"] == {"topK": 5, "searchMethod": "hybrid"}
    assert config["matchPolicy"]["minCoverage"] == 0.75
    assert config["corpusFingerprint"] == evaluation_set.corpus_fingerprint
    assert run.corpus_generation == evaluation_set.corpus_generation

    # The per-result match explanation is persisted, not recomputed on read.
    [result] = run.results
    assert result.results[0]["match"]["matched"] is True
    assert result.results[0]["match"]["judgmentId"] == str(judgment.id)


def test_editing_a_query_does_not_rewrite_a_completed_run(
    store, dataset, prepared, monkeypatch
):
    """Requirement: editing query text must not alter historical results."""
    evaluation_set, case, document, judgment = prepared
    pipeline = _pipeline(store, dataset.id)
    chunk = _chunk(store, document.id, judgment.start_offset, judgment.end_offset)
    _stub_search(monkeypatch, [{"chunkId": str(chunk.id), "score": 0.9}])

    run = asyncio.run(
        runner.execute_run(
            store,
            qdrant=None,
            set_id=evaluation_set.id,
            pipeline_ids=[pipeline.id],
            search_config={},
        )
    )
    assert run.results[0].query_text == "what is a widget?"

    query = store.search_queries.get(case.query_id)
    store.search_queries.update(
        case.query_id, query.model_copy(update={"text": "completely rewritten"})
    )

    reloaded = store.evaluation.list_run_results(run.id)
    assert reloaded[0].query_text == "what is a widget?"


def test_deleting_a_pipeline_does_not_delete_the_evaluation_set(
    store, dataset, prepared, monkeypatch
):
    """Requirement 23."""
    evaluation_set, _, document, judgment = prepared
    pipeline = _pipeline(store, dataset.id)
    chunk = _chunk(store, document.id, judgment.start_offset, judgment.end_offset)
    _stub_search(monkeypatch, [{"chunkId": str(chunk.id), "score": 0.9}])

    run = asyncio.run(
        runner.execute_run(
            store,
            qdrant=None,
            set_id=evaluation_set.id,
            pipeline_ids=[pipeline.id],
            search_config={},
        )
    )

    store.pipeline_runs.rows.pop(pipeline.id)

    # The set survives, and the run keeps the pipeline's name for provenance.
    assert service.get_set(store, evaluation_set.id) is not None
    assert store.evaluation.list_run_results(run.id)[0].pipeline_name == "pipeline-a"


def test_a_failing_query_is_recorded_without_abandoning_the_run(
    store, dataset, prepared, monkeypatch
):
    """Partial results plus an explicit failure count beat nothing at all."""
    evaluation_set, _, _, _ = prepared
    pipeline = _pipeline(store, dataset.id)

    async def exploding_search(store_sql, qdrant, request):
        raise RuntimeError("qdrant unavailable")

    monkeypatch.setattr(runner, "search_db", exploding_search)

    run = asyncio.run(
        runner.execute_run(
            store,
            qdrant=None,
            set_id=evaluation_set.id,
            pipeline_ids=[pipeline.id],
            search_config={},
        )
    )
    [result] = store.evaluation.list_run_results(run.id)
    assert "qdrant unavailable" in result.error
    assert run.metrics[str(pipeline.id)]["operational"]["failedQueryCount"] == 1


# ----------------------------------------------------- candidate-assisted flow


def test_candidate_suggestions_return_dataset_spans_not_chunk_ids(
    store, dataset, prepared, monkeypatch
):
    """Requirement 22: the annotation aid must not leak pipeline identity into
    ground truth."""
    evaluation_set, _, document, judgment = prepared
    pipeline = _pipeline(store, dataset.id, "suggester")
    chunk = _chunk(store, document.id, 0, 60, text="Widgets are described here.")
    _stub_search(monkeypatch, [{"chunkId": str(chunk.id), "score": 0.8}])

    candidates = asyncio.run(
        runner.suggest_candidates(
            store,
            qdrant=None,
            set_id=evaluation_set.id,
            query_text="what is a widget?",
            pipeline_ids=[pipeline.id],
            search_config={},
        )
    )

    [candidate] = candidates
    assert candidate["documentId"] == str(document.id)
    assert candidate["startOffset"] == 0
    assert candidate["endOffset"] == 60
    # No chunk identity is carried into what the user would annotate.
    assert "chunkId" not in candidate

    # And accepting one produces an ordinary Dataset-span judgment.
    case = service.add_case(store, evaluation_set.id, query_text="second query")
    accepted = service.add_judgment(
        store,
        case.id,
        document_id=uuid.UUID(candidate["documentId"]),
        start_offset=candidate["startOffset"],
        end_offset=candidate["endOffset"],
    )
    assert accepted.document_id == document.id
    assert accepted.quote == TEXT[0:60]


# ------------------------------------------------------------------- deletion


def test_deleting_a_query_referenced_by_a_case_is_refused(store, prepared):
    """Requirement 24."""
    _, case, _, _ = prepared

    with pytest.raises(service.EvaluationError) as exc:
        service.delete_query(store, case.query_id)
    assert exc.value.status == 409
    assert "evaluation case" in exc.value.message


def test_deleting_an_unreferenced_query_is_allowed(store):
    query = store.search_queries.create(SearchQuery(text="orphan", is_saved=True))
    service.delete_query(store, query.id)
    assert store.search_queries.get(query.id) is None


def test_deleting_a_set_with_runs_requires_confirmation(
    store, dataset, prepared, monkeypatch
):
    evaluation_set, _, document, judgment = prepared
    pipeline = _pipeline(store, dataset.id)
    chunk = _chunk(store, document.id, judgment.start_offset, judgment.end_offset)
    _stub_search(monkeypatch, [{"chunkId": str(chunk.id), "score": 0.9}])

    asyncio.run(
        runner.execute_run(
            store,
            qdrant=None,
            set_id=evaluation_set.id,
            pipeline_ids=[pipeline.id],
            search_config={},
        )
    )

    with pytest.raises(service.EvaluationError) as exc:
        service.delete_set(store, evaluation_set.id)
    assert exc.value.status == 409

    service.delete_set(store, evaluation_set.id, force=True)
    assert store.evaluation.get_set(evaluation_set.id) is None


def test_running_a_set_with_no_annotated_cases_is_refused(store, dataset):
    evaluation_set = service.create_set(store, dataset_id=dataset.id, name="empty")
    service.add_case(store, evaluation_set.id, query_text="unanswered")
    pipeline = _pipeline(store, dataset.id)

    with pytest.raises(service.EvaluationError) as exc:
        asyncio.run(
            runner.execute_run(
                store,
                qdrant=None,
                set_id=evaluation_set.id,
                pipeline_ids=[pipeline.id],
                search_config={},
            )
        )
    assert "no annotated cases" in exc.value.message
