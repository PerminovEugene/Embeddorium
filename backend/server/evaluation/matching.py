"""The single, centralized policy for deciding whether a retrieved chunk hit a
ground-truth passage.

Why this is one module
----------------------
Every alternative is wrong in a way that is easy to miss:

* Comparing **chunk ids** cannot work at all — ground truth is annotated on the
  Dataset corpus, before any chunker has run, so there is no chunk id to compare.
* Comparing **text strings** breaks the moment a chunker's boundaries differ from
  the annotator's selection: a chunk containing the whole relevant paragraph plus
  surrounding context is a *correct* retrieval, but its text is not equal to the
  judged quote.
* Requiring **identical boundaries** would make the benchmark measure "does this
  chunker split exactly where the annotator selected", which is not retrieval
  quality.

So the policy is offset-overlap on the canonical document text. Two pipelines
with completely different chunk sizes are then judged on the same question: did
the text you returned actually cover the passage the user needed?

The default threshold
---------------------
A one-character intersection is not a hit. A chunk that ends one character into a
400-character relevant passage has told the user essentially nothing, and counting
it would inflate every metric. The default therefore requires *meaningful
coverage of the expected passage*: at least ``DEFAULT_MIN_COVERAGE`` of the
judgment's characters must fall inside the retrieved chunk.

Coverage is deliberately measured as a fraction of the **expected passage**, not
of the chunk. Measuring against the chunk would punish large chunks for being
large — a 4000-character chunk that fully contains the 100-character answer
covers only 2.5% of itself but 100% of what was needed, and it is a perfect hit.

This module is pure: no I/O, no ORM, no framework. That is what makes the policy
independently testable and cheap to extend — future modes (structural block
matching, strict containment) slot into ``MatchMode`` without touching the
runner, the metrics, or the API.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import StrEnum
from typing import Iterable, Optional


class MatchMode(StrEnum):
    """How a retrieved span is compared to an expected passage.

    COVERAGE
        The default. Match when the retrieved span covers at least
        ``min_coverage`` of the expected passage's characters.
    ANY_OVERLAP
        Match on any non-empty intersection. Useful for diagnosing "did the
        pipeline get anywhere near the right text", never as a headline metric.
    CONTAINMENT
        Match only when the retrieved span fully contains the expected passage.
        The strictest mode; penalises chunkers that split a relevant passage.
    """

    COVERAGE = "coverage"
    ANY_OVERLAP = "any_overlap"
    CONTAINMENT = "containment"


# Require half the expected passage. Low enough that a reasonable chunker which
# clips a sentence still scores, high enough that an incidental few-character
# overlap at a chunk boundary does not.
DEFAULT_MIN_COVERAGE = 0.5


@dataclass(frozen=True)
class MatchPolicy:
    """Configuration for passage matching, snapshotted into every run."""

    mode: MatchMode = MatchMode.COVERAGE
    min_coverage: float = DEFAULT_MIN_COVERAGE

    def to_dict(self) -> dict:
        return {"mode": str(self.mode), "minCoverage": self.min_coverage}

    @classmethod
    def from_dict(cls, raw: Optional[dict]) -> "MatchPolicy":
        """Rebuild a policy from a run's stored config snapshot.

        Unknown or malformed values fall back to the defaults rather than
        raising: a historical run must stay readable even if its stored policy
        predates a later change to the enum.
        """
        if not raw:
            return cls()
        try:
            mode = MatchMode(str(raw.get("mode", MatchMode.COVERAGE)))
        except ValueError:
            mode = MatchMode.COVERAGE
        raw_coverage = raw.get("minCoverage", DEFAULT_MIN_COVERAGE)
        try:
            coverage = float(raw_coverage)
        except (TypeError, ValueError):
            coverage = DEFAULT_MIN_COVERAGE
        if not 0.0 < coverage <= 1.0:
            coverage = DEFAULT_MIN_COVERAGE
        return cls(mode=mode, min_coverage=coverage)


@dataclass(frozen=True)
class Span:
    """A half-open character range ``[start, end)`` in one document."""

    document_id: str
    start: int
    end: int

    @property
    def length(self) -> int:
        return max(0, self.end - self.start)


@dataclass(frozen=True)
class ExpectedPassage:
    """A ground-truth passage, reduced to what matching needs."""

    judgment_id: str
    document_id: str
    start: int
    end: int
    grade: int

    @property
    def length(self) -> int:
        return max(0, self.end - self.start)


@dataclass(frozen=True)
class MatchDecision:
    """Why a retrieved result did or did not count as relevant.

    Persisted per retrieved result so the UI can answer "did this pipeline get
    the right document but the wrong section?" without recomputing anything.
    """

    matched: bool
    judgment_id: Optional[str] = None
    overlap_chars: int = 0
    # Fraction of the *expected passage* covered by the retrieved span.
    coverage: float = 0.0
    grade: int = 0
    # Every judgment this result overlaps meaningfully, not just the best one:
    # one chunk can legitimately cover several expected passages, and Recall@K
    # needs all of them to dedupe correctly.
    matched_judgment_ids: tuple[str, ...] = ()
    reason: str = ""

    def to_dict(self) -> dict:
        return {
            "matched": self.matched,
            "judgmentId": self.judgment_id,
            "overlapChars": self.overlap_chars,
            "coverage": round(self.coverage, 6),
            "grade": self.grade,
            "matchedJudgmentIds": list(self.matched_judgment_ids),
            "reason": self.reason,
        }


def overlap_chars(a_start: int, a_end: int, b_start: int, b_end: int) -> int:
    """Characters shared by two half-open ranges (0 when disjoint)."""
    return max(0, min(a_end, b_end) - max(a_start, b_start))


def _passes(policy: MatchPolicy, overlap: int, expected: ExpectedPassage) -> bool:
    """Whether *overlap* against *expected* satisfies *policy*."""
    if overlap <= 0:
        return False
    if policy.mode is MatchMode.ANY_OVERLAP:
        return True
    if expected.length <= 0:
        return False
    if policy.mode is MatchMode.CONTAINMENT:
        return overlap >= expected.length
    return (overlap / expected.length) >= policy.min_coverage


def evaluate_result(
    retrieved: Optional[Span],
    expected_passages: Iterable[ExpectedPassage],
    policy: MatchPolicy,
) -> MatchDecision:
    """Decide whether one retrieved span matches any expected passage.

    Returns a decision naming the *best* matched judgment (highest coverage,
    tie-broken by grade) while also listing every judgment matched, so callers
    can both explain the result to a human and deduplicate for Recall@K.

    A ``retrieved`` of ``None`` — a chunk whose offsets the chunker never
    recorded — is reported as unmatched with an explicit reason rather than
    silently treated as a miss. Structure-aware chunkers legitimately produce
    such chunks, and a benchmark that quietly scored them as failures would
    misattribute a *tracking* gap to a *retrieval* gap.
    """
    if retrieved is None:
        return MatchDecision(
            matched=False, reason="retrieved chunk has no canonical offsets"
        )

    same_document = [
        expected
        for expected in expected_passages
        if expected.document_id == retrieved.document_id
    ]
    if not same_document:
        return MatchDecision(matched=False, reason="different document")

    best: Optional[tuple[float, int, ExpectedPassage, int]] = None
    matched_ids: list[str] = []
    best_near_miss: Optional[tuple[int, float]] = None

    for expected in same_document:
        overlap = overlap_chars(
            retrieved.start, retrieved.end, expected.start, expected.end
        )
        if overlap <= 0:
            continue
        coverage = overlap / expected.length if expected.length else 0.0
        if _passes(policy, overlap, expected):
            matched_ids.append(expected.judgment_id)
            candidate = (coverage, expected.grade, expected, overlap)
            if best is None or (coverage, expected.grade) > (best[0], best[1]):
                best = candidate
        elif best_near_miss is None or overlap > best_near_miss[0]:
            best_near_miss = (overlap, coverage)

    if best is None:
        if best_near_miss is not None:
            overlap, coverage = best_near_miss
            return MatchDecision(
                matched=False,
                overlap_chars=overlap,
                coverage=coverage,
                reason=(
                    f"overlap too small: covered {coverage:.1%} of the expected "
                    f"passage, policy requires {policy.min_coverage:.0%}"
                ),
            )
        return MatchDecision(
            matched=False, reason="right document, no overlap with any expected passage"
        )

    coverage, grade, expected, overlap = best
    return MatchDecision(
        matched=True,
        judgment_id=expected.judgment_id,
        overlap_chars=overlap,
        coverage=coverage,
        grade=grade,
        matched_judgment_ids=tuple(matched_ids),
        reason=f"covered {coverage:.1%} of the expected passage",
    )
