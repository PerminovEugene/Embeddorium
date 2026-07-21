"""Tests for the retrieval metrics.

Each metric is checked against a hand-worked expected value rather than against
the implementation's own output, which is the only way these tests can actually
catch a wrong formula.
"""

from __future__ import annotations

import math

import pytest

from backend.server.evaluation.matching import ExpectedPassage, MatchDecision
from backend.server.evaluation.metrics import (
    RankedResult,
    aggregate_metrics,
    case_metrics,
    hit_rate_at_k,
    mrr_at_k,
    ndcg_at_k,
    passage_coverage_at_k,
    recall_at_k,
)

DOC = "doc-1"


def _hit(rank: int, *judgment_ids: str, grade: int = 2) -> RankedResult:
    return RankedResult(
        rank=rank,
        decision=MatchDecision(
            matched=True,
            judgment_id=judgment_ids[0],
            grade=grade,
            matched_judgment_ids=tuple(judgment_ids),
            coverage=1.0,
        ),
    )


def _miss(rank: int) -> RankedResult:
    return RankedResult(rank=rank, decision=MatchDecision(matched=False))


def _passage(judgment_id: str, start: int, end: int, grade: int = 2):
    return ExpectedPassage(
        judgment_id=judgment_id, document_id=DOC, start=start, end=end, grade=grade
    )


# ------------------------------------------------------------------ hit rate


def test_hit_rate_is_one_when_any_relevant_result_is_within_k():
    results = [_miss(1), _miss(2), _hit(3, "j1")]
    assert hit_rate_at_k(results, 3) == 1.0


def test_hit_rate_is_zero_when_the_only_hit_falls_outside_k():
    results = [_miss(1), _miss(2), _hit(3, "j1")]
    assert hit_rate_at_k(results, 2) == 0.0


# --------------------------------------------------------------------- recall


def test_recall_deduplicates_matched_expected_passages():
    """Three results all covering the same passage must not score 3/2 recall."""
    expected = [_passage("j1", 0, 100), _passage("j2", 200, 300)]
    results = [_hit(1, "j1"), _hit(2, "j1"), _hit(3, "j1")]
    # One distinct judgment found out of two.
    assert recall_at_k(results, expected, 10) == 0.5


def test_recall_gives_partial_credit_for_multi_passage_cases():
    expected = [
        _passage("j1", 0, 100),
        _passage("j2", 200, 300),
        _passage("j3", 400, 500),
    ]
    results = [_hit(1, "j1"), _hit(2, "j3")]
    assert recall_at_k(results, expected, 10) == pytest.approx(2 / 3)


def test_recall_counts_every_passage_a_single_chunk_covered():
    """One large chunk covering two expected passages earns credit for both."""
    expected = [_passage("j1", 0, 100), _passage("j2", 200, 300)]
    results = [_hit(1, "j1", "j2")]
    assert recall_at_k(results, expected, 10) == 1.0


# ------------------------------------------------------------------------ MRR


def test_mrr_uses_the_first_relevant_rank():
    results = [_miss(1), _hit(2, "j1"), _hit(3, "j2")]
    assert mrr_at_k(results, 10) == pytest.approx(0.5)


def test_mrr_is_one_when_the_top_result_is_relevant():
    assert mrr_at_k([_hit(1, "j1"), _miss(2)], 10) == 1.0


def test_mrr_is_zero_when_no_relevant_result_is_within_k():
    assert mrr_at_k([_miss(1), _hit(5, "j1")], 3) == 0.0


# ----------------------------------------------------------------------- nDCG


def test_ndcg_respects_graded_relevance():
    """Surfacing the highly-relevant passage first must beat surfacing the
    partially-relevant one first."""
    expected = [_passage("hi", 0, 10, grade=3), _passage("lo", 20, 30, grade=1)]

    best_first = [_hit(1, "hi", grade=3), _hit(2, "lo", grade=1)]
    worst_first = [_hit(1, "lo", grade=1), _hit(2, "hi", grade=3)]

    assert ndcg_at_k(best_first, expected, 10) > ndcg_at_k(worst_first, expected, 10)


def test_ndcg_is_one_for_the_ideal_ordering():
    expected = [_passage("hi", 0, 10, grade=3), _passage("lo", 20, 30, grade=1)]
    ideal = [_hit(1, "hi", grade=3), _hit(2, "lo", grade=1)]
    assert ndcg_at_k(ideal, expected, 10) == pytest.approx(1.0)


def test_ndcg_matches_a_hand_computed_value():
    """One relevant (grade 2, gain 3) passage retrieved at rank 2.

    DCG  = 3 / log2(3)
    IDCG = 3 / log2(2) = 3
    """
    expected = [_passage("j1", 0, 10, grade=2)]
    results = [_miss(1), _hit(2, "j1", grade=2)]
    assert ndcg_at_k(results, expected, 10) == pytest.approx((3 / math.log2(3)) / 3)


def test_ndcg_never_exceeds_one_when_a_passage_is_retrieved_repeatedly():
    """Each expected passage may contribute its gain only once."""
    expected = [_passage("j1", 0, 10, grade=3)]
    results = [_hit(1, "j1", grade=3), _hit(2, "j1", grade=3), _hit(3, "j1", grade=3)]
    assert ndcg_at_k(results, expected, 10) == pytest.approx(1.0)


# ------------------------------------------------------------ passage coverage


def test_passage_coverage_unions_several_retrieved_chunks():
    """A relevant section split across three smaller chunks is fully covered by
    their union, even though no single chunk covers it."""
    expected = [_passage("j1", 0, 300)]
    spans = [(DOC, 0, 100), (DOC, 100, 200), (DOC, 200, 300)]
    assert passage_coverage_at_k(spans, expected) == pytest.approx(1.0)


def test_passage_coverage_reports_partial_coverage():
    expected = [_passage("j1", 0, 400)]
    assert passage_coverage_at_k([(DOC, 0, 100)], expected) == pytest.approx(0.25)


def test_passage_coverage_does_not_double_count_overlapping_chunks():
    """Overlapping chunks must not push coverage above 100%."""
    expected = [_passage("j1", 0, 100)]
    spans = [(DOC, 0, 100), (DOC, 0, 100), (DOC, 50, 100)]
    assert passage_coverage_at_k(spans, expected) == pytest.approx(1.0)


def test_passage_coverage_ignores_spans_from_other_documents():
    expected = [_passage("j1", 0, 100)]
    assert passage_coverage_at_k([("other-doc", 0, 100)], expected) == 0.0


def test_passage_coverage_tolerates_rank_holes_without_offsets():
    """None entries hold a rank slot for results whose chunker recorded no
    offsets; they contribute nothing but must not shift the others."""
    expected = [_passage("j1", 0, 100)]
    assert passage_coverage_at_k([None, (DOC, 0, 100)], expected) == pytest.approx(1.0)


# ------------------------------------------------------------------ assembly


def test_case_metrics_slices_spans_by_rank_not_by_compacted_position():
    """The K cutoff must select the top-K *ranks*. A rank-3 span must not be
    counted at K=2 just because an earlier result had no offsets."""
    expected = [_passage("j1", 0, 100)]
    results = [_miss(1), _miss(2), _hit(3, "j1")]
    spans = [None, None, (DOC, 0, 100)]

    metrics = case_metrics(results, expected, spans, k_values=(2, 3))
    assert metrics["passageCoverage@2"] == 0.0
    assert metrics["passageCoverage@3"] == pytest.approx(1.0)


def test_case_metrics_returns_nothing_for_a_case_with_no_expected_passages():
    """An explicitly-empty case has no retrieval quality to score; scoring it 0
    would be a lie and scoring it 1 would be unearned."""
    assert case_metrics([_miss(1)], [], []) == {}


def test_aggregate_ignores_cases_that_reported_no_metrics():
    aggregated = aggregate_metrics([{"recall@5": 1.0}, {}, {"recall@5": 0.0}])
    assert aggregated["recall@5"] == pytest.approx(0.5)


def test_aggregate_of_nothing_is_empty():
    assert aggregate_metrics([{}, {}]) == {}
