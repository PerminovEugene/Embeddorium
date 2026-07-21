"""Tests for the centralized chunk-to-passage matching policy.

The policy is the load-bearing piece of the whole benchmark: get it wrong and
every metric is confidently wrong. These tests pin the two properties that
matter most — different chunkers must be able to match the same judgment, and
trivial intersections must not count.
"""

from __future__ import annotations

from backend.server.evaluation.matching import (
    DEFAULT_MIN_COVERAGE,
    ExpectedPassage,
    MatchMode,
    MatchPolicy,
    Span,
    evaluate_result,
    overlap_chars,
)

DOC = "doc-1"
OTHER_DOC = "doc-2"

# The expected passage: characters [100, 200) of DOC.
PASSAGE = ExpectedPassage(
    judgment_id="j1", document_id=DOC, start=100, end=200, grade=2
)


def test_overlap_chars_is_zero_for_disjoint_ranges():
    assert overlap_chars(0, 10, 10, 20) == 0
    assert overlap_chars(0, 10, 5, 20) == 5


def test_different_chunk_boundaries_match_the_same_judgment():
    """Requirement: the evaluator must support different chunkers returning
    different ranges around the same relevant passage."""
    policy = MatchPolicy()

    # A large chunk that fully contains the passage plus lots of context.
    big_chunk = Span(DOC, 0, 1000)
    # A tight chunk that is almost exactly the passage.
    tight_chunk = Span(DOC, 98, 205)
    # A chunk offset from the passage but still covering most of it.
    shifted_chunk = Span(DOC, 140, 400)

    for span in (big_chunk, tight_chunk, shifted_chunk):
        decision = evaluate_result(span, [PASSAGE], policy)
        assert decision.matched, f"{span} should match"
        assert decision.judgment_id == "j1"


def test_coverage_is_measured_against_the_expected_passage_not_the_chunk():
    """A 1000-char chunk containing the 100-char answer is a perfect hit, even
    though the passage is only 10% of the chunk."""
    decision = evaluate_result(Span(DOC, 0, 1000), [PASSAGE], MatchPolicy())
    assert decision.matched
    assert decision.coverage == 1.0


def test_tiny_accidental_intersection_does_not_count_as_a_match():
    """Requirement: a one-character intersection must not be a hit."""
    # Chunk ends one character into the passage.
    decision = evaluate_result(Span(DOC, 0, 101), [PASSAGE], MatchPolicy())
    assert not decision.matched
    assert decision.overlap_chars == 1
    assert "too small" in decision.reason


def test_coverage_just_below_and_just_above_the_threshold():
    """The default policy requires meaningful coverage of the expected passage."""
    policy = MatchPolicy()
    assert policy.min_coverage == DEFAULT_MIN_COVERAGE

    # 49 of 100 characters -> below threshold.
    assert not evaluate_result(Span(DOC, 0, 149), [PASSAGE], policy).matched
    # 50 of 100 characters -> exactly at threshold, which counts.
    assert evaluate_result(Span(DOC, 0, 150), [PASSAGE], policy).matched


def test_same_offsets_in_a_different_document_never_match():
    """Offsets are only meaningful within one document."""
    decision = evaluate_result(Span(OTHER_DOC, 100, 200), [PASSAGE], MatchPolicy())
    assert not decision.matched
    assert decision.reason == "different document"


def test_right_document_wrong_section_is_reported_distinctly():
    """The UI must be able to say 'right document, wrong section'."""
    decision = evaluate_result(Span(DOC, 500, 900), [PASSAGE], MatchPolicy())
    assert not decision.matched
    assert "no overlap" in decision.reason


def test_chunk_without_offsets_is_reported_not_silently_missed():
    """Structure-aware chunkers record no offsets; that is a tracking gap, not a
    retrieval failure, and must be labelled as such."""
    decision = evaluate_result(None, [PASSAGE], MatchPolicy())
    assert not decision.matched
    assert "no canonical offsets" in decision.reason


def test_one_chunk_overlapping_several_passages_reports_all_of_them():
    """Recall@K depends on knowing every judgment a result covered, not just the
    best one."""
    second = ExpectedPassage(
        judgment_id="j2", document_id=DOC, start=300, end=400, grade=3
    )
    decision = evaluate_result(Span(DOC, 0, 1000), [PASSAGE, second], MatchPolicy())
    assert decision.matched
    assert set(decision.matched_judgment_ids) == {"j1", "j2"}
    # The best match is reported as the primary one; ties on coverage break
    # toward the higher grade.
    assert decision.judgment_id == "j2"
    assert decision.grade == 3


def test_any_overlap_mode_accepts_a_single_character():
    decision = evaluate_result(
        Span(DOC, 0, 101), [PASSAGE], MatchPolicy(mode=MatchMode.ANY_OVERLAP)
    )
    assert decision.matched


def test_containment_mode_requires_the_whole_passage():
    policy = MatchPolicy(mode=MatchMode.CONTAINMENT)
    assert not evaluate_result(Span(DOC, 100, 199), [PASSAGE], policy).matched
    assert evaluate_result(Span(DOC, 100, 200), [PASSAGE], policy).matched


def test_policy_round_trips_through_a_run_config_snapshot():
    """A completed run must stay interpretable via its stored policy."""
    policy = MatchPolicy(mode=MatchMode.CONTAINMENT, min_coverage=0.8)
    assert MatchPolicy.from_dict(policy.to_dict()) == policy


def test_malformed_stored_policy_falls_back_to_defaults():
    """A historical run must stay readable even if its stored policy is odd."""
    assert MatchPolicy.from_dict({"mode": "nonsense"}).mode is MatchMode.COVERAGE
    assert MatchPolicy.from_dict({"minCoverage": 0}).min_coverage == (
        DEFAULT_MIN_COVERAGE
    )
    assert MatchPolicy.from_dict(None) == MatchPolicy()
