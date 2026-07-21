"""Retrieval metrics, derived purely from Relevance Judgments and ranked results.

Everything here is a pure function of ``(ranked match decisions, expected
passages, k)``. No I/O, no ORM, no framework — so the numbers can be tested
directly against hand-worked examples, which is the only way to trust them.

What is measured, and what is deliberately not
----------------------------------------------
This is a *retrieval* benchmark. It asks whether the pipeline put the right
passages in front of the user, and how early. It does not ask whether an LLM
then wrote a good answer — no factuality, faithfulness or answer-similarity
scoring appears anywhere in this feature.

On Precision@K
--------------
Precision@K is computed and reported, but deliberately not promoted as a
headline metric. Precision divides by *all* retrieved results, which silently
assumes every unjudged result is irrelevant. Annotation here is not exhaustive:
a user marks the passages they find, and a pipeline may legitimately retrieve a
genuinely relevant passage nobody got round to judging. Counting that as a false
positive would report a pipeline as worse than it is. Recall, Hit Rate, MRR and
nDCG only ever divide by things the user *did* judge, so they stay honest under
partial annotation.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Iterable, Optional, Sequence

from backend.server.evaluation.matching import ExpectedPassage, MatchDecision

# The K values reported by default. Metrics are computed at each cutoff so a
# pipeline that finds the answer at rank 8 is visibly different from one that
# finds it at rank 1, without needing a separate run per K.
DEFAULT_K_VALUES: tuple[int, ...] = (1, 3, 5, 10)


@dataclass(frozen=True)
class RankedResult:
    """One retrieved result at a rank, with its matching decision.

    ``rank`` is 1-based: rank 1 is the top result. Reciprocal-rank arithmetic
    assumes this, and an off-by-one here would be invisible but wrong.
    """

    rank: int
    decision: MatchDecision


def _matched_judgment_ids(result: RankedResult) -> tuple[str, ...]:
    """Every judgment this result matched (empty when it matched none)."""
    if not result.decision.matched:
        return ()
    if result.decision.matched_judgment_ids:
        return result.decision.matched_judgment_ids
    # Older/partial decisions may carry only the best judgment.
    return (result.decision.judgment_id,) if result.decision.judgment_id else ()


def hit_rate_at_k(results: Sequence[RankedResult], k: int) -> float:
    """1.0 when at least one expected passage was retrieved in the top *k*.

    Per-case this is binary; the aggregate is the fraction of cases that scored
    1.0, which is the "how often does this pipeline find *anything* useful"
    number.
    """
    return 1.0 if any(r.decision.matched for r in results if r.rank <= k) else 0.0


def recall_at_k(
    results: Sequence[RankedResult], expected: Sequence[ExpectedPassage], k: int
) -> float:
    """Fraction of *distinct* expected passages covered by the top *k*.

    Deduplication is the whole point. One retrieved chunk can overlap several
    expected passages, and several retrieved chunks can overlap the same one.
    Counting matches instead of distinct judgments would let a pipeline score
    100% recall by returning ten chunks that all cover the same single passage
    while missing the other three entirely.

    A case with several relevant passages gets partial credit when only some are
    found, which is what makes this more informative than Hit Rate.
    """
    if not expected:
        return 0.0
    found: set[str] = set()
    for result in results:
        if result.rank <= k:
            found.update(_matched_judgment_ids(result))
    return len(found) / len(expected)


def mrr_at_k(results: Sequence[RankedResult], k: int) -> float:
    """Reciprocal rank of the *first* relevant result in the top *k*.

    1.0 when the top result is relevant, 0.5 at rank 2, 0 when nothing relevant
    appears within the cutoff. Sensitive only to where the first hit lands,
    which is exactly what "how far does the user have to read" means.
    """
    for result in sorted(results, key=lambda r: r.rank):
        if result.rank > k:
            break
        if result.decision.matched:
            return 1.0 / result.rank
    return 0.0


def _gain(grade: int) -> float:
    """Exponential gain for a relevance grade: ``2**grade - 1``.

    With the grade mapping (partially=1, relevant=2, highly=3) this yields gains
    of 1, 3 and 7. The exponential form is the standard nDCG gain and is chosen
    deliberately over a linear one: it makes a highly-relevant passage worth
    materially more than two partially-relevant ones, so a pipeline is rewarded
    for surfacing the *best* passage early rather than several mediocre ones.
    """
    return float(2**grade - 1) if grade > 0 else 0.0


def ndcg_at_k(
    results: Sequence[RankedResult], expected: Sequence[ExpectedPassage], k: int
) -> float:
    """Graded ranking quality in ``[0, 1]``, normalised by the ideal ordering.

    DCG sums ``gain / log2(rank + 1)`` over the top *k*, so an equally relevant
    passage is worth less the later it appears. Each expected passage may
    contribute its gain only once (first, i.e. highest, position it was found at)
    — otherwise repeatedly retrieving one passage would inflate the score past
    the ideal and push nDCG above 1.

    IDCG is the DCG of the best achievable ordering: every expected passage,
    sorted by grade descending, packed into the top ranks.
    """
    if not expected:
        return 0.0

    credited: set[str] = set()
    dcg = 0.0
    for result in sorted(results, key=lambda r: r.rank):
        if result.rank > k:
            break
        for judgment_id in _matched_judgment_ids(result):
            if judgment_id in credited:
                continue
            credited.add(judgment_id)
            grade = next((e.grade for e in expected if e.judgment_id == judgment_id), 0)
            dcg += _gain(grade) / math.log2(result.rank + 1)

    ideal_grades = sorted((e.grade for e in expected), reverse=True)[:k]
    idcg = sum(
        _gain(grade) / math.log2(rank + 1)
        for rank, grade in enumerate(ideal_grades, start=1)
    )
    return (dcg / idcg) if idcg > 0 else 0.0


def _merge_intervals(intervals: Iterable[tuple[int, int]]) -> list[tuple[int, int]]:
    """Union of half-open ranges, merged so overlaps are not double-counted."""
    ordered = sorted(intervals)
    merged: list[tuple[int, int]] = []
    for start, end in ordered:
        if end <= start:
            continue
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def passage_coverage_at_k(
    retrieved_spans: Sequence[Optional[tuple[str, int, int]]],
    expected: Sequence[ExpectedPassage],
) -> float:
    """Fraction of annotated ground-truth *characters* covered by the retrieved
    spans.

    This is the metric that catches bad chunking. A pipeline can score a perfect
    Hit Rate while every retrieved chunk clips the relevant section in half —
    Hit Rate says "found it", coverage says "you returned 40% of what mattered".
    It also rewards the opposite case fairly: when one relevant section is split
    across three smaller retrieved chunks, their union covers it fully and
    coverage reports 1.0 even though no single chunk did.

    Retrieved spans are unioned per document before measuring, so overlapping
    chunks cannot push coverage above 100%.

    Args:
        retrieved_spans: ``(document_id, start, end)`` per result, **one entry
            per rank in rank order**, with ``None`` where a result had no
            canonical offsets. Rank alignment is what makes ``[:k]`` in
            ``case_metrics`` select exactly the top-K results; a compacted list
            that dropped the ``None`` holes would silently pull in results from
            beyond the cutoff.
        expected: The expected passages for this case.
    """
    total_expected = sum(e.length for e in expected)
    if total_expected <= 0:
        return 0.0

    by_document: dict[str, list[tuple[int, int]]] = {}
    for span in retrieved_spans:
        # None entries are results whose chunker recorded no offsets; they hold
        # a rank slot so slicing by K stays aligned, but contribute no coverage.
        if span is None:
            continue
        document_id, start, end = span
        by_document.setdefault(document_id, []).append((start, end))
    merged = {
        document_id: _merge_intervals(spans)
        for document_id, spans in by_document.items()
    }

    covered = 0
    for passage in expected:
        for start, end in merged.get(passage.document_id, []):
            covered += max(0, min(end, passage.end) - max(start, passage.start))
    return min(1.0, covered / total_expected)


def precision_at_k(results: Sequence[RankedResult], k: int) -> float:
    """Fraction of the top *k* results that matched a judgment.

    Reported for completeness only — see the module docstring on why this is not
    a headline metric under non-exhaustive annotation.
    """
    within = [r for r in results if r.rank <= k]
    if not within:
        return 0.0
    return sum(1 for r in within if r.decision.matched) / len(within)


def case_metrics(
    results: Sequence[RankedResult],
    expected: Sequence[ExpectedPassage],
    retrieved_spans: Sequence[Optional[tuple[str, int, int]]],
    k_values: Sequence[int] = DEFAULT_K_VALUES,
) -> dict:
    """All per-query metrics at every cutoff, keyed ``"<metric>@<k>"``.

    A case explicitly marked as having no relevant passage (``expected`` empty)
    yields no retrieval-quality metrics: there is nothing to find, so a score of
    0 would be a lie and a score of 1 would be unearned. The caller excludes such
    cases from the aggregate instead.
    """
    if not expected:
        return {}

    metrics: dict = {}
    for k in k_values:
        metrics[f"hitRate@{k}"] = hit_rate_at_k(results, k)
        metrics[f"recall@{k}"] = recall_at_k(results, expected, k)
        metrics[f"mrr@{k}"] = mrr_at_k(results, k)
        metrics[f"ndcg@{k}"] = ndcg_at_k(results, expected, k)
        metrics[f"precision@{k}"] = precision_at_k(results, k)
        metrics[f"passageCoverage@{k}"] = passage_coverage_at_k(
            retrieved_spans[:k], expected
        )
    return metrics


def aggregate_metrics(per_case: Sequence[dict]) -> dict:
    """Mean of each metric across cases, ignoring cases that reported none.

    Cases with no expected passages contribute an empty dict and are simply
    absent from the average, so an explicitly-empty case never drags the score
    up or down.
    """
    scored = [m for m in per_case if m]
    if not scored:
        return {}
    keys = sorted({key for metrics in scored for key in metrics})
    return {key: sum(m.get(key, 0.0) for m in scored) / len(scored) for key in keys}
