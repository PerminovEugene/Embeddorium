"""Contract tests for the XML format parser.

Structural rendering behavior is covered in depth by ``test_xml_markdown.py``;
this module pins the plugin contract and the Estonian legal-act regression
fixture that motivated the rewrite.
"""

from pathlib import Path

from backend.plugins.parse_source.formats.xml import XmlFormatParser
from backend.shared.xml_utils import extract_document_title

FIXTURES_DIR = Path(__file__).parent / "fixtures"


def _load_fixture(name: str) -> str:
    return (FIXTURES_DIR / name).read_text(encoding="utf-8")


# --- shared title helper ----------------------------------------------------
#
# `extract_document_title` is a schema-agnostic best-effort title used by the
# `filter_documents` actor. It shares the renderer's analysis, so a Juurakt act
# title is found through the Juurakt *profile* while generic documents fall back
# to the conventional title-tag strategy — no vocabulary is hard-coded here.


def test_extract_document_title_returns_act_title_via_profile():
    assert extract_document_title(_load_fixture("sample_act.xml")) == "Land Tax Act"


def test_extract_document_title_returns_empty_string_when_missing():
    content = "<oigusakt xmlns='Juurakt'><sisu>no title here</sisu></oigusakt>"

    assert extract_document_title(content) == ""


def test_extract_document_title_returns_empty_string_on_malformed_xml():
    assert extract_document_title("<not <valid xml") == ""


def test_generic_parser_does_not_import_the_title_helper():
    """The generic parser must not be coupled to the shared title helper."""
    source = Path(XmlFormatParser.__module__.replace(".", "/") + ".py").read_text()

    assert "extract_document_title" not in source


# --- plugin contract --------------------------------------------------------


def test_parser_declares_markdown_output_format():
    assert XmlFormatParser.config.output_format == "markdown"


def test_parser_does_not_raise_on_malformed_xml():
    assert XmlFormatParser().parse("<not <valid xml") == "<not <valid xml"


def test_parser_handles_empty_content():
    assert XmlFormatParser().parse("") == ""


# --- Estonian legal act regression -----------------------------------------


def test_parser_renders_act_title_as_a_single_h1():
    text = XmlFormatParser().parse(_load_fixture("sample_act.xml"))

    assert text.startswith("# Land Tax Act")
    assert text.count("Land Tax Act") == 1


def test_parser_keeps_act_body_text():
    text = XmlFormatParser().parse(_load_fixture("sample_act.xml"))

    assert "Land tax is a tax based on the taxable value of land." in text
    assert "Object of taxation" in text
    assert "Land tax is imposed on all land" in text


def test_parser_renders_chapters_and_sections_as_nested_headings():
    text = XmlFormatParser().parse(_load_fixture("ports_act_sample.xml"))

    assert "### peatykk — 2 Water traffic safety requirements" in text
    assert "#### paragrahv — § 4. Waters and entrances" in text


def test_parser_renders_clauses_as_list_items_not_headings():
    text = XmlFormatParser().parse(_load_fixture("ports_act_sample.xml"))

    assert "- **alampunkt:** 1) enabling berthing of water craft;" in text
    assert "# alampunkt" not in text


def test_parser_does_not_emit_duplicate_numbering():
    """`loigeNr` 1 and `kuvatavNr` "(1)" are the same ordinal; only one shows."""
    text = XmlFormatParser().parse(_load_fixture("ports_act_sample.xml"))

    assert "- **loige:** (1) A port shall have waters" in text
    assert "1 (1)" not in text


def test_parser_drops_uuid_identifiers_but_keeps_data_attributes():
    text = XmlFormatParser().parse(_load_fixture("sample_act.xml"))

    assert "e8491bb7" not in text
    assert "502062023001" in text  # globaalID is data, not plumbing


def test_parser_output_is_chunkable_into_sections():
    """The whole point: a section-aware chunker must find real boundaries."""
    from backend.plugins.chunkers.base import ChunkInput
    from backend.plugins.chunkers.text_section import SectionChunker

    text = XmlFormatParser().parse(_load_fixture("ports_act_sample.xml"))

    chunks = SectionChunker({}).chunk(ChunkInput(text=text))

    assert len(chunks) > 2
    assert any("This Act regulates ports." in chunk.text for chunk in chunks)
    assert any("reception of waste from ships." in chunk.text for chunk in chunks)
    # Headings carry their section's identity into the chunk.
    assert any("peatykk — 2" in chunk.text for chunk in chunks)
