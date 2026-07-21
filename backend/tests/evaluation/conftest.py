"""An in-memory stand-in for ``SqlStore``, scoped to the evaluation tests.

The repo's server tests normally use ``MagicMock`` stores, which works well when
a handler makes a couple of lookups. The evaluation service instead performs
real multi-step work — resolving a case to its set to its dataset, re-slicing
document text, enforcing uniqueness — and a MagicMock would happily return
mocks for all of it, so the tests would pass without exercising any rule.

This fake implements just enough real behaviour (identity, filtering, cascade on
delete) for those rules to be genuinely tested without a live Postgres.
"""

from __future__ import annotations

import uuid
from typing import Optional

import pytest

from backend.shared.models import (
    DatasetPreparationStatus,
    Document,
    EvaluationCase,
    EvaluationRun,
    EvaluationSet,
    PipelineRun,
    RelevanceGrade,
    RelevanceJudgment,
    SearchQuery,
    WebDataset,
)


class FakeDatasetRepo:
    def __init__(self) -> None:
        self.rows: dict[uuid.UUID, WebDataset] = {}

    def add(self, dataset: WebDataset) -> WebDataset:
        self.rows[dataset.id] = dataset
        return dataset

    def get(self, dataset_id):
        return self.rows.get(dataset_id)


class FakeDocumentRepo:
    def __init__(self) -> None:
        self.rows: dict[uuid.UUID, Document] = {}

    def add(self, document: Document) -> Document:
        self.rows[document.id] = document
        return document

    def get(self, document_id):
        return self.rows.get(document_id)

    def list_by_dataset(self, dataset_id, *, limit=200, offset=0):
        matched = [d for d in self.rows.values() if d.dataset_id == dataset_id]
        matched.sort(key=lambda d: str(d.id))
        return matched[offset : offset + limit]

    def count_by_dataset(self, dataset_id):
        return sum(1 for d in self.rows.values() if d.dataset_id == dataset_id)


class FakeSearchQueryRepo:
    def __init__(self, store) -> None:
        self.rows: dict[uuid.UUID, SearchQuery] = {}
        self._store = store

    def create(self, query: SearchQuery) -> SearchQuery:
        saved = query.model_copy(update={"id": query.id or uuid.uuid4()})
        self.rows[saved.id] = saved
        return saved

    def get(self, query_id):
        return self.rows.get(query_id)

    def get_many(self, query_ids):
        return [self.rows[q] for q in query_ids if q in self.rows]

    def list_recent(self, limit=100, *, saved_only=False):
        rows = list(self.rows.values())
        if saved_only:
            rows = [r for r in rows if r.is_saved]
        return rows

    def find_saved_by_text(self, text):
        return next(
            (r for r in self.rows.values() if r.is_saved and r.text == text), None
        )

    def update(self, query_id, query: SearchQuery):
        if query_id not in self.rows:
            return None
        self.rows[query_id] = query.model_copy(update={"id": query_id})
        return self.rows[query_id]

    def reference_counts(self, query_id):
        cases = sum(
            1 for c in self._store.evaluation.cases.values() if c.query_id == query_id
        )
        searches = sum(1 for s in self._store.searches.rows if s.query_id == query_id)
        return cases, searches

    def delete(self, query_id):
        return self.rows.pop(query_id, None) is not None


class FakeSearchRepo:
    def __init__(self) -> None:
        self.rows: list = []

    def create(self, search):
        self.rows.append(search)
        return search

    def list_recent(self, limit=100):
        return list(reversed(self.rows))[:limit]


class FakePipelineRunRepo:
    def __init__(self) -> None:
        self.rows: dict[uuid.UUID, PipelineRun] = {}

    def add(self, run: PipelineRun) -> PipelineRun:
        self.rows[run.id] = run
        return run

    def get(self, run_id):
        return self.rows.get(run_id)


class FakeChunkRepo:
    def __init__(self) -> None:
        self.rows: dict[uuid.UUID, object] = {}

    def add(self, chunk):
        self.rows[chunk.id] = chunk
        return chunk

    def get_many(self, chunk_ids):
        return [self.rows[c] for c in chunk_ids if c in self.rows]


class FakeEvaluationRepo:
    def __init__(self) -> None:
        self.sets: dict[uuid.UUID, EvaluationSet] = {}
        self.cases: dict[uuid.UUID, EvaluationCase] = {}
        self.judgments: dict[uuid.UUID, RelevanceJudgment] = {}
        self.runs: dict[uuid.UUID, EvaluationRun] = {}
        self.run_results: list = []

    # sets
    def create_set(self, evaluation_set: EvaluationSet) -> EvaluationSet:
        saved = evaluation_set.model_copy(update={"id": uuid.uuid4()})
        self.sets[saved.id] = saved
        return saved

    def get_set(self, set_id):
        found = self.sets.get(set_id)
        return found.model_copy(deep=True) if found else None

    def list_sets(self, *, dataset_id=None, limit=100):
        rows = list(self.sets.values())
        if dataset_id is not None:
            rows = [s for s in rows if s.dataset_id == dataset_id]
        return [s.model_copy(deep=True) for s in rows][:limit]

    def update_set(
        self,
        set_id,
        *,
        name=None,
        description=None,
        corpus_generation=None,
        corpus_fingerprint=None,
    ):
        row = self.sets.get(set_id)
        if row is None:
            return None
        if name is not None:
            row.name = name
        if description is not None:
            row.description = description
        if corpus_generation is not None:
            row.corpus_generation = corpus_generation
            row.corpus_fingerprint = corpus_fingerprint
        return row.model_copy(deep=True)

    def delete_set(self, set_id):
        if set_id not in self.sets:
            return False
        # Mirror the schema's ON DELETE CASCADE so tests see real consequences.
        for case_id in [
            c.id for c in self.cases.values() if c.evaluation_set_id == set_id
        ]:
            self.delete_case(case_id)
        for run_id in [
            r.id for r in self.runs.values() if r.evaluation_set_id == set_id
        ]:
            self.runs.pop(run_id, None)
        self.sets.pop(set_id)
        return True

    def count_runs_for_set(self, set_id):
        return sum(1 for r in self.runs.values() if r.evaluation_set_id == set_id)

    # cases
    def create_case(self, case: EvaluationCase) -> EvaluationCase:
        saved = case.model_copy(update={"id": uuid.uuid4()})
        self.cases[saved.id] = saved
        return saved

    def get_case(self, case_id):
        found = self.cases.get(case_id)
        return found.model_copy(deep=True) if found else None

    def list_cases(self, set_id):
        rows = [c for c in self.cases.values() if c.evaluation_set_id == set_id]
        rows.sort(key=lambda c: c.position)
        return [c.model_copy(deep=True) for c in rows]

    def update_case(
        self, case_id, *, no_relevant_passage=None, notes=None, position=None
    ):
        row = self.cases.get(case_id)
        if row is None:
            return None
        if no_relevant_passage is not None:
            row.no_relevant_passage = no_relevant_passage
        if notes is not None:
            row.notes = notes
        if position is not None:
            row.position = position
        return row.model_copy(deep=True)

    def delete_case(self, case_id):
        if case_id not in self.cases:
            return False
        for judgment_id in [
            j.id for j in self.judgments.values() if j.case_id == case_id
        ]:
            self.judgments.pop(judgment_id, None)
        self.cases.pop(case_id)
        return True

    # judgments
    def create_judgment(self, judgment: RelevanceJudgment) -> RelevanceJudgment:
        saved = judgment.model_copy(update={"id": uuid.uuid4()})
        self.judgments[saved.id] = saved
        return saved

    def get_judgment(self, judgment_id):
        return self.judgments.get(judgment_id)

    def list_judgments_for_case(self, case_id):
        rows = [j for j in self.judgments.values() if j.case_id == case_id]
        rows.sort(key=lambda j: (str(j.document_id), j.start_offset))
        return [j.model_copy(deep=True) for j in rows]

    def list_judgments_for_set(self, set_id):
        case_ids = {c.id for c in self.cases.values() if c.evaluation_set_id == set_id}
        return [
            j.model_copy(deep=True)
            for j in self.judgments.values()
            if j.case_id in case_ids
        ]

    def update_judgment(self, judgment_id, *, grade=None, note=None):
        row = self.judgments.get(judgment_id)
        if row is None:
            return None
        if grade is not None:
            # The real repository round-trips through _to_relevance_judgment,
            # which coerces the stored int back to the enum; mirror that so the
            # fake cannot hide a type difference from the tests.
            row.grade = RelevanceGrade(grade)
        if note is not None:
            row.note = note
        return row.model_copy(deep=True)

    def delete_judgment(self, judgment_id):
        return self.judgments.pop(judgment_id, None) is not None

    def count_judgments_by_case(self, set_id):
        counts: dict[uuid.UUID, int] = {}
        for judgment in self.list_judgments_for_set(set_id):
            counts[judgment.case_id] = counts.get(judgment.case_id, 0) + 1
        return counts

    # runs
    def create_run(self, run: EvaluationRun) -> EvaluationRun:
        saved = run.model_copy(update={"id": uuid.uuid4()})
        self.runs[saved.id] = saved
        return saved

    def get_run(self, run_id):
        found = self.runs.get(run_id)
        return found.model_copy(deep=True) if found else None

    def list_runs(self, *, set_id=None, limit=100):
        rows = list(self.runs.values())
        if set_id is not None:
            rows = [r for r in rows if r.evaluation_set_id == set_id]
        return [r.model_copy(deep=True) for r in rows][:limit]

    def update_run_status(
        self,
        run_id,
        *,
        status,
        error=None,
        metrics=None,
        started=False,
        completed=False,
    ):
        row = self.runs.get(run_id)
        if row is None:
            return None
        row.status = status
        if error is not None:
            row.error = error
        if metrics is not None:
            row.metrics = metrics
        return row.model_copy(deep=True)

    def delete_run(self, run_id):
        return self.runs.pop(run_id, None) is not None

    def add_run_results(self, results):
        self.run_results.extend(results)

    def list_run_results(self, run_id):
        return [r for r in self.run_results if r.run_id == run_id]

    def clear_run_results(self, run_id):
        self.run_results = [r for r in self.run_results if r.run_id != run_id]


class FakeStore:
    """Assembles the fake repositories with the same attribute names as SqlStore."""

    def __init__(self) -> None:
        self.datasets = FakeDatasetRepo()
        self.documents = FakeDocumentRepo()
        self.pipeline_runs = FakePipelineRunRepo()
        self.chunks = FakeChunkRepo()
        self.evaluation = FakeEvaluationRepo()
        self.searches = FakeSearchRepo()
        self.search_queries = FakeSearchQueryRepo(self)


@pytest.fixture
def store() -> FakeStore:
    return FakeStore()


@pytest.fixture
def dataset(store: FakeStore) -> WebDataset:
    return store.datasets.add(
        WebDataset(
            id=uuid.uuid4(),
            name="docs",
            url="https://example.test",
            preparation_status=DatasetPreparationStatus.PREPARED,
            preparation_generation=1,
        )
    )


@pytest.fixture
def document_factory(store: FakeStore, tmp_path, monkeypatch):
    """Create a canonical document whose parsed text lives in a temp file.

    Text is written and read through the real ``source_files`` helpers, so the
    tests exercise the same read path production uses — which is what makes the
    Unicode and newline assertions meaningful rather than tautological.
    """
    import backend.shared.pipeline.source_files as source_files

    monkeypatch.setattr(source_files, "DATASETS_DIR", tmp_path)

    def _make(text: str, *, dataset_id: Optional[uuid.UUID] = None, url: str = "a.xml"):
        document_id = uuid.uuid4()
        target_dataset = dataset_id
        rel_path = source_files.write_source_file(
            dataset_id=str(target_dataset),
            source_id=str(document_id),
            kind="parsed",
            content=text,
            extension="txt",
        )
        return store.documents.add(
            Document(
                id=document_id,
                source_url=url,
                dataset_id=target_dataset,
                text_path=rel_path,
                text_hash=None,
            )
        )

    return _make
