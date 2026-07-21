"""Tests for the passage-annotation workflow.

Covers the properties the whole benchmark rests on: judgments are stored as
canonical document spans, offsets survive Unicode and newlines intact, and a
judgment resolves to the same text after a reload.
"""

from __future__ import annotations

import uuid

import pytest

from backend.server.evaluation import service
from backend.server.evaluation.corpus import hash_text
from backend.shared.models import RelevanceGrade, WebDataset


@pytest.fixture
def annotated(store, dataset, document_factory):
    """A set with one case, ready for judgments."""
    evaluation_set = service.create_set(store, dataset_id=dataset.id, name="benchmark")
    case = service.add_case(store, evaluation_set.id, query_text="what is a widget?")
    return evaluation_set, case


def test_marking_a_passage_stores_canonical_offsets_and_the_quote(
    store, dataset, document_factory, annotated
):
    """Requirement 6: a user can mark a passage using canonical text offsets."""
    _, case = annotated
    text = "Intro paragraph. A widget is a small device. Trailing text."
    document = document_factory(text, dataset_id=dataset.id)

    start = text.index("A widget")
    end = start + len("A widget is a small device.")

    judgment = service.add_judgment(
        store,
        case.id,
        document_id=document.id,
        start_offset=start,
        end_offset=end,
        grade=int(RelevanceGrade.HIGHLY_RELEVANT),
    )

    assert judgment.document_id == document.id
    assert judgment.start_offset == start
    assert judgment.end_offset == end
    # The quote is re-read from the canonical document, not trusted from input.
    assert judgment.quote == "A widget is a small device."
    assert judgment.quote_hash == hash_text(judgment.quote)
    assert judgment.grade is RelevanceGrade.HIGHLY_RELEVANT


def test_several_passages_can_be_marked_for_one_query(
    store, dataset, document_factory, annotated
):
    """Requirement 7."""
    _, case = annotated
    text = "AAAA BBBB CCCC DDDD"
    document = document_factory(text, dataset_id=dataset.id)

    service.add_judgment(
        store, case.id, document_id=document.id, start_offset=0, end_offset=4
    )
    service.add_judgment(
        store, case.id, document_id=document.id, start_offset=10, end_offset=14
    )

    judgments = store.evaluation.list_judgments_for_case(case.id)
    assert [j.quote for j in judgments] == ["AAAA", "CCCC"]


def test_passages_from_several_documents_can_be_marked_for_one_query(
    store, dataset, document_factory, annotated
):
    """Requirement 8."""
    _, case = annotated
    first = document_factory("first document text", dataset_id=dataset.id, url="a.xml")
    second = document_factory(
        "second document text", dataset_id=dataset.id, url="b.xml"
    )

    service.add_judgment(
        store, case.id, document_id=first.id, start_offset=0, end_offset=5
    )
    service.add_judgment(
        store, case.id, document_id=second.id, start_offset=0, end_offset=6
    )

    judgments = store.evaluation.list_judgments_for_case(case.id)
    assert {j.document_id for j in judgments} == {first.id, second.id}


def test_judgment_resolves_to_the_same_text_after_reload(
    store, dataset, document_factory, annotated
):
    """Requirement 9: the highlight must be stable across a reload.

    Reloading means re-reading the document and re-slicing at the stored
    offsets, which is exactly what the viewer does — so this asserts the
    property the UI depends on rather than a UI detail.
    """
    _, case = annotated
    text = "Alpha beta gamma delta."
    document = document_factory(text, dataset_id=dataset.id)

    judgment = service.add_judgment(
        store, case.id, document_id=document.id, start_offset=6, end_offset=10
    )
    assert judgment.quote == "beta"

    reloaded = store.evaluation.list_judgments_for_case(case.id)[0]
    from backend.shared.pipeline.corpus_identity import read_document_text

    fresh_text = read_document_text(store.documents.get(reloaded.document_id))
    assert fresh_text[reloaded.start_offset : reloaded.end_offset] == "beta"

    report = service.staleness_report(store, case.evaluation_set_id)
    assert report.stale_judgments == []


@pytest.mark.parametrize(
    "text,needle",
    [
        # Multi-byte characters: offsets are in characters, not bytes. If any
        # layer switched to byte offsets these would land in the wrong place.
        ("Präambel: Das Größenmaß beträgt 5 m.", "Größenmaß"),
        # Non-BMP: an emoji is one Python character but two UTF-16 code units,
        # which is where a naive browser/server mismatch shows up.
        ("Status 🎯 target reached, see details.", "target reached"),
        # CJK.
        ("序文。 この装置は小型です。 終わり。", "この装置は小型です"),
        # LF newlines: offsets must survive line breaks.
        ("First line.\nSecond line matters.\nThird.", "Second line matters"),
        # Tabs and blank lines.
        ("a\n\nb\tc\nrelevant passage here\nend", "relevant passage here"),
    ],
)
def test_unicode_and_newlines_produce_correct_offsets(
    store, dataset, document_factory, annotated, text, needle
):
    """Requirement 10."""
    _, case = annotated
    document = document_factory(text, dataset_id=dataset.id)

    start = text.index(needle)
    end = start + len(needle)

    judgment = service.add_judgment(
        store,
        case.id,
        document_id=document.id,
        start_offset=start,
        end_offset=end,
        # The client sends what it selected; a mismatch must be rejected.
        expected_quote=needle,
    )
    assert judgment.quote == needle


def test_crlf_source_is_measured_in_canonical_not_on_disk_coordinates(
    store, dataset, document_factory, annotated
):
    """A CRLF source file is read as LF, and offsets live in *that* space.

    ``read_source_file`` opens in text mode, so Python's universal-newline
    handling collapses each stored ``\\r\\n`` to a single ``\\n``. Every consumer
    — chunkers, the document-content API, judgment verification — reads through
    that same path, so they agree and offsets are valid. This test pins that
    contract explicitly, because a future change that started returning raw
    bytes would shift every offset in a CRLF document by one per preceding line
    and would otherwise fail silently.
    """
    from backend.shared.pipeline.corpus_identity import read_document_text

    on_disk = "First line.\r\nSecond line matters.\r\nThird."
    document = document_factory(on_disk, dataset_id=dataset.id)

    canonical = read_document_text(document)
    assert "\r" not in canonical
    assert len(canonical) == len(on_disk) - 2  # two CRLFs collapsed

    needle = "Second line matters"
    start = canonical.index(needle)

    judgment = service.add_judgment(
        store,
        case_id=annotated[1].id,
        document_id=document.id,
        start_offset=start,
        end_offset=start + len(needle),
        expected_quote=needle,
    )
    assert judgment.quote == needle

    # And the span still verifies on a later re-read, which is what staleness
    # detection relies on.
    assert service.staleness_report(store, annotated[0].id).stale_judgments == []


def test_mismatched_client_quote_is_rejected(
    store, dataset, document_factory, annotated
):
    """A viewer that transformed the text before measuring the selection must
    fail loudly at annotation time, not silently store a wrong span."""
    _, case = annotated
    document = document_factory("The quick brown fox.", dataset_id=dataset.id)

    with pytest.raises(service.EvaluationError) as exc:
        service.add_judgment(
            store,
            case.id,
            document_id=document.id,
            start_offset=4,
            end_offset=9,
            expected_quote="brown",  # actually "quick"
        )
    assert "does not match the document" in exc.value.message


def test_judgment_in_another_datasets_document_is_rejected(
    store, dataset, document_factory, annotated
):
    """An Evaluation Set must not span several Datasets."""
    _, case = annotated
    other_dataset = store.datasets.add(
        WebDataset(id=uuid.uuid4(), name="other", url="https://other.test")
    )
    foreign = document_factory("foreign text", dataset_id=other_dataset.id)

    with pytest.raises(service.EvaluationError) as exc:
        service.add_judgment(
            store, case.id, document_id=foreign.id, start_offset=0, end_offset=7
        )
    assert exc.value.status == 409
    assert "different dataset" in exc.value.message


def test_selection_beyond_the_end_of_the_document_is_rejected(
    store, dataset, document_factory, annotated
):
    _, case = annotated
    document = document_factory("short", dataset_id=dataset.id)

    with pytest.raises(service.EvaluationError):
        service.add_judgment(
            store, case.id, document_id=document.id, start_offset=0, end_offset=999
        )


def test_duplicate_span_for_one_case_is_rejected(
    store, dataset, document_factory, annotated
):
    _, case = annotated
    document = document_factory("alpha beta", dataset_id=dataset.id)

    service.add_judgment(
        store, case.id, document_id=document.id, start_offset=0, end_offset=5
    )
    with pytest.raises(service.EvaluationError) as exc:
        service.add_judgment(
            store, case.id, document_id=document.id, start_offset=0, end_offset=5
        )
    assert exc.value.status == 409


def test_whitespace_only_selection_is_rejected(
    store, dataset, document_factory, annotated
):
    _, case = annotated
    document = document_factory("alpha    beta", dataset_id=dataset.id)

    with pytest.raises(service.EvaluationError) as exc:
        service.add_judgment(
            store, case.id, document_id=document.id, start_offset=5, end_offset=9
        )
    assert "empty" in exc.value.message


def test_no_relevant_passage_conflicts_with_existing_judgments(
    store, dataset, document_factory, annotated
):
    """'No answer here' and 'here are the passages' are contradictory claims."""
    _, case = annotated
    document = document_factory("alpha beta", dataset_id=dataset.id)
    service.add_judgment(
        store, case.id, document_id=document.id, start_offset=0, end_offset=5
    )

    with pytest.raises(service.EvaluationError) as exc:
        service.update_case(store, case.id, no_relevant_passage=True)
    assert exc.value.status == 409


def test_grade_can_be_changed_after_the_fact(
    store, dataset, document_factory, annotated
):
    _, case = annotated
    document = document_factory("alpha beta", dataset_id=dataset.id)
    judgment = service.add_judgment(
        store, case.id, document_id=document.id, start_offset=0, end_offset=5
    )

    updated = service.update_judgment(
        store, judgment.id, grade=int(RelevanceGrade.PARTIALLY_RELEVANT), note="partial"
    )
    assert updated.grade is RelevanceGrade.PARTIALLY_RELEVANT
    assert updated.note == "partial"
