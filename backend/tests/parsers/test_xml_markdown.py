"""Behavioral tests for the schema-agnostic XML → markdown pipeline.

Organised as: one section per structural shape the classifier recognises, then
cross-cutting invariants that must hold for *every* fixture in the module. The
invariants are the real contract — the per-shape tests pin the rendering that
satisfies them.
"""

from __future__ import annotations

import re
from pathlib import Path
from xml.etree import ElementTree

import pytest

from backend.plugins.parse_source.xml_markdown import (
    AnalysisOptions,
    AttributePolicy,
    NodeShape,
    XmlParseError,
    build_document,
    render_xml_to_markdown,
)
from backend.plugins.parse_source.xml_markdown.analysis import dedupe_numbering
from backend.plugins.parse_source.xml_markdown.names import resolve_display_prefixes
from backend.plugins.parse_source.xml_markdown.text import (
    is_layout_whitespace,
    normalize_inline_run,
)

FIXTURES_DIR = Path(__file__).parent / "fixtures"


def render(content: str, **kwargs) -> str:
    return render_xml_to_markdown(content, **kwargs)


# --- fixtures ---------------------------------------------------------------

FLAT_RECORD = "<person><name>Alice</name><age>32</age></person>"

NESTED_SECTIONS = (
    "<manual>"
    "<chapter><number>1</number><title>Getting started</title>"
    "<topic><title>Install</title><body>Download the archive and unpack it.</body></topic>"
    "<topic><title>Configure</title><body>Copy the sample configuration file.</body></topic>"
    "</chapter>"
    "<chapter><number>2</number><title>Reference</title>"
    "<topic><title>Commands</title><body>Every command accepts a verbose flag.</body></topic>"
    "<topic><title>Options</title><body>Options may be supplied in any order.</body></topic>"
    "</chapter>"
    "</manual>"
)

TRANSPARENT_WRAPPERS = (
    "<doc><body><content><para>Only text here.</para></content></body></doc>"
)

REPEATED_SCALARS = (
    "<doc><tags><tag>alpha</tag><tag>beta</tag><tag>gamma</tag></tags></doc>"
)

REPEATED_RECORDS = (
    "<doc><people>"
    "<person><name>Alice</name><age>32</age></person>"
    "<person><name>Bob</name><age>41</age></person>"
    "</people></doc>"
)

NUMBERED_LIST = (
    "<doc><list>"
    "<item><num>1)</num><text>First thing.</text></item>"
    "<item><num>2)</num><text>Second thing.</text></item>"
    "<item><num>3)</num><text>Third thing.</text></item>"
    "</list></doc>"
)

RECTANGULAR_TABLE = (
    "<report><grid>"
    "<line><cell>Region</cell><cell>Total</cell></line>"
    "<line><cell>North</cell><cell>10</cell></line>"
    "<line><cell>South</cell><cell>20</cell></line>"
    "</grid></report>"
)

RAGGED_TABLE = (
    "<report><grid>"
    "<line><cell>A</cell><cell>B</cell></line>"
    "<line><cell>C</cell></line>"
    "<line><cell>D</cell><cell>E</cell><cell>F</cell></line>"
    "</grid></report>"
)

MIXED_EMPHASIS = (
    "<doc><p>Alpha <em>stressed</em> and <strong>loud</strong> end.</p></doc>"
)

MIXED_WITH_BREAK = "<doc><p>First line<br/>second line.</p></doc>"

ATTRIBUTE_ONLY = '<doc><measure unit="kg"/><note>after</note></doc>'

DATA_ATTRIBUTES = '<doc><item href="https://example.test/a" xml:lang="et" unit="kg" code="A1">Value</item></doc>'

UUID_IDENTIFIERS = (
    '<doc><item id="e8491bb7-b745-4167-8179-3b7aff415e66" '
    'trace="3c7e93fa-56ee-4bc4-847d-36769593d2fd" code="KEEP">Text</item></doc>'
)

NAMESPACE_COLLISION = '<feed xmlns:a="urn:alpha" xmlns:d="urn:delta"><a:amount>10</a:amount><d:amount>20</d:amount></feed>'

CDATA_DOCUMENT = "<doc><note><![CDATA[a < b & c]]></note><tail>after</tail></doc>"

EMPTY_ELEMENTS = "<doc><blank/><filled>x</filled></doc>"


def _deep_tree(levels: int = 8) -> str:
    body = "Body text. " * 45
    opening = "".join(f"<level><title>Level {i}</title>" for i in range(1, levels + 1))
    return f"<doc>{opening}<para>{body}</para>{'</level>' * levels}</doc>"


DEEP_TREE = _deep_tree()

ALL_FIXTURES = [
    FLAT_RECORD,
    NESTED_SECTIONS,
    TRANSPARENT_WRAPPERS,
    REPEATED_SCALARS,
    REPEATED_RECORDS,
    NUMBERED_LIST,
    RECTANGULAR_TABLE,
    RAGGED_TABLE,
    MIXED_EMPHASIS,
    MIXED_WITH_BREAK,
    ATTRIBUTE_ONLY,
    DATA_ATTRIBUTES,
    UUID_IDENTIFIERS,
    NAMESPACE_COLLISION,
    CDATA_DOCUMENT,
    EMPTY_ELEMENTS,
    DEEP_TREE,
]


def _legal_fixture() -> str:
    return (FIXTURES_DIR / "ports_act_sample.xml").read_text(encoding="utf-8")


# --- 1. flat record ---------------------------------------------------------


def test_flat_record_keeps_every_field_associated_with_its_label():
    text = render(FLAT_RECORD)

    assert "- **name:** Alice" in text
    assert "- **age:** 32" in text


def test_flat_record_does_not_invent_a_title_from_a_data_field():
    """Promoting `name` to a title would destroy the name -> Alice association."""
    text = render(FLAT_RECORD)

    assert not text.startswith("# Alice")


# --- 2. nested sections -----------------------------------------------------


def test_nested_sections_nest_heading_levels():
    text = render(NESTED_SECTIONS)

    assert "# chapter — 1 Getting started" in text
    assert "# chapter — 2 Reference" in text
    assert "Download the archive and unpack it." in text


def test_sibling_sections_are_classified_consistently():
    """Uneven text weight must not render one sibling as a heading and one as a bullet."""
    document, _ = build_document(NESTED_SECTIONS)
    chapters = document.root.children

    assert len({chapter.shape for chapter in chapters}) == 1


# --- 3. transparent wrappers ------------------------------------------------


def test_transparent_wrappers_collapse():
    text = render(TRANSPARENT_WRAPPERS)

    assert "Only text here." in text
    for wrapper in ("# content", "# para", "**content:**"):
        assert wrapper not in text


def test_wrapper_collapse_keeps_the_outermost_label():
    """Collapsing must not lose the field name a reader would search for."""
    text = render(TRANSPARENT_WRAPPERS)

    assert "body" in text


# --- 4. repeated scalars ----------------------------------------------------


def test_repeated_scalars_render_as_one_labelled_list():
    text = render(REPEATED_SCALARS)

    assert "**tag:**" in text
    for value in ("- alpha", "- beta", "- gamma"):
        assert value in text


def test_repeated_scalars_keep_their_values():
    """Regression: marking a run must not erase the entries' own content."""
    text = render(REPEATED_SCALARS)

    assert "- **tag:**\n- **tag:**" not in text


# --- 5. repeated records ----------------------------------------------------


def test_repeated_records_render_as_repeated_compact_records():
    text = render(REPEATED_RECORDS)

    assert text.count("- **person:**") == 2
    assert "  - **name:** Alice" in text
    assert "  - **age:** 41" in text


def test_repeated_records_are_not_a_heading_tree():
    text = render(REPEATED_RECORDS)

    assert "# person" not in text


# --- 6. numbered lists ------------------------------------------------------


def test_numbered_list_items_keep_source_numbering():
    text = render(NUMBERED_LIST)

    assert "- **item:** 1) First thing." in text
    assert "- **item:** 3) Third thing." in text


@pytest.mark.parametrize(
    ("values", "expected"),
    [
        (["1", "(1)"], ["(1)"]),
        (["1", "§ 1."], ["§ 1."]),
        (["3", "3<sup>1</sup>)"], ["3<sup>1</sup>)"]),
        (["1", "1999"], ["1", "1999"]),
        (["2", "Installation"], ["2", "Installation"]),
    ],
)
def test_dedupe_numbering_drops_only_redundant_display_forms(values, expected):
    assert dedupe_numbering(values) == expected


# --- 7/8. tables ------------------------------------------------------------


def test_rectangular_table_renders_as_a_markdown_table():
    text = render(RECTANGULAR_TABLE)

    assert "| Region | Total |" in text
    assert "| North | 10 |" in text
    assert "| South | 20 |" in text


def test_table_detection_is_structural_not_name_based():
    """`grid`/`line`/`cell` are not table vocabulary, yet must be detected."""
    document, _ = build_document(RECTANGULAR_TABLE)
    grid = document.root.children[0]

    assert grid.shape is NodeShape.TABLE


def test_ragged_table_keeps_row_and_cell_boundaries():
    text = render(RAGGED_TABLE)

    assert "| A | B |" not in text  # not forced into a rectangular table
    assert "- **line 2**" in text
    for value in ("A", "B", "C", "D", "E", "F"):
        assert f"**cell:** {value}" in text


def test_table_cells_escape_markdown_delimiters():
    content = (
        "<report><grid>"
        "<line><cell>Head</cell><cell>Other</cell></line>"
        "<line><cell>a | b</cell><cell>plain</cell></line>"
        "</grid></report>"
    )

    text = render(content)

    assert r"a \| b" in text


# --- 9/10. mixed content ----------------------------------------------------


def test_mixed_content_maps_inline_semantics():
    text = render(MIXED_EMPHASIS)

    assert "Alpha *stressed* and **loud** end." in text


def test_mixed_content_is_never_a_heading():
    text = render(MIXED_EMPHASIS)

    assert "# p" not in text


def test_empty_inline_element_becomes_a_line_break_with_tail_intact():
    text = render(MIXED_WITH_BREAK)

    assert text == "First line  \nsecond line."


def test_unmapped_empty_inline_element_is_preserved_as_a_marker():
    text = render("<doc><p>See <marker/> here.</p></doc>")

    assert text == "See <marker/> here."


def test_unknown_inline_wrapper_preserves_its_content():
    text = render("<doc><p>Alpha <custom>kept</custom> tail.</p></doc>")

    assert text == "Alpha kept tail."


def test_links_and_superscripts_render_inline():
    assert "[the docs](https://x.test)" in render(
        '<doc><p>See <a href="https://x.test">the docs</a> now.</p></doc>'
    )
    assert "3¹" in render("<doc><p>Note 3<sup>1</sup> applies.</p></doc>")


# --- whitespace -------------------------------------------------------------


def test_layout_whitespace_is_distinguished_from_separator_whitespace():
    assert is_layout_whitespace("\n    ")
    assert not is_layout_whitespace(" ")


def test_inline_run_normalization_keeps_boundary_spaces():
    assert normalize_inline_run(" tail.") == " tail."
    assert normalize_inline_run("\n    ") == ""
    assert normalize_inline_run("Alpha   beta") == "Alpha beta"


def test_paragraph_boundaries_survive_normalization():
    text = render("<doc><note>First para.\n\nSecond para.</note></doc>")

    assert "First para." in text
    assert "Second para." in text


def test_no_space_is_introduced_before_punctuation():
    text = render("<doc><p>Alpha <em>bold</em> .</p></doc>")

    assert " ." not in text


# --- 11/12/13. attributes ---------------------------------------------------


def test_attribute_only_elements_survive():
    text = render(ATTRIBUTE_ONLY)

    assert "unit: kg" in text


def test_meaningful_attributes_are_preserved_by_default():
    text = render(DATA_ATTRIBUTES)

    for expected in ("https://example.test/a", "xml:lang: et", "unit: kg", "code: A1"):
        assert expected in text


def test_uuid_shaped_identifiers_are_dropped_by_default():
    text = render(UUID_IDENTIFIERS)

    assert "e8491bb7" not in text
    assert "3c7e93fa" not in text
    assert "code: KEEP" in text


def test_fidelity_policy_preserves_every_attribute():
    text = render(
        UUID_IDENTIFIERS,
        analysis_options=AnalysisOptions(attribute_policy=AttributePolicy.ALL),
    )

    assert "e8491bb7-b745-4167-8179-3b7aff415e66" in text


def test_none_policy_drops_every_attribute():
    text = render(
        DATA_ATTRIBUTES,
        analysis_options=AnalysisOptions(attribute_policy=AttributePolicy.NONE),
    )

    assert "unit" not in text
    assert "Value" in text


# --- 14. namespaces ---------------------------------------------------------


def test_colliding_local_names_are_disambiguated_with_declared_prefixes():
    text = render(NAMESPACE_COLLISION)

    assert "- **a:amount:** 10" in text
    assert "- **d:amount:** 20" in text


def test_unique_local_names_are_not_qualified():
    text = render('<feed xmlns="urn:alpha"><amount>10</amount><label>x</label></feed>')

    assert "**amount:**" in text
    assert "alpha:amount" not in text


def test_default_namespace_prefix_is_derived_from_the_uri_not_a_counter():
    prefixes = resolve_display_prefixes(
        ["{urn:example:atom}title", "{urn:example:dublin}title"],
        {"urn:example:atom": "", "urn:example:dublin": ""},
    )

    assert prefixes == {"urn:example:atom": "atom", "urn:example:dublin": "dublin"}


# --- 15/16. CDATA and empty elements ---------------------------------------


def test_cdata_is_treated_as_text():
    text = render(CDATA_DOCUMENT)

    assert "a < b & c" in text


def test_standalone_empty_elements_are_omitted():
    """Documented policy: outside mixed content an empty element has no content."""
    text = render(EMPTY_ELEMENTS)

    assert "blank" not in text
    assert "- **filled:** x" in text


# --- 17. deep trees ---------------------------------------------------------


def test_deep_hierarchy_stays_distinguishable_past_six_levels():
    text = render(DEEP_TREE)

    assert "###### level — Level 6" in text
    assert "####### " not in text
    # Level 7 continues the hierarchy as a breadcrumb rather than another `######`.
    assert "Level 6 › level — Level 7**" in text


def test_heading_level_follows_semantic_not_xml_depth():
    """Collapsed wrappers cost no heading level, so buried content stays shallow."""
    buried = (
        "<doc><a><b><c>"
        "<chapter><number>1</number><title>One</title>"
        "<topic><title>Alpha</title><body>Alpha body text.</body></topic>"
        "<topic><title>Beta</title><body>Beta body text.</body></topic>"
        "</chapter>"
        "</c></b></a></doc>"
    )

    text = render(buried)

    # `a`, `b` and `c` are pure wrappers, so a chapter buried four elements
    # deep still renders at the top heading level.
    headings = [line for line in text.splitlines() if line.startswith("#")]

    assert headings == ["# chapter — 1 One"]


def test_pathologically_deep_input_is_bounded():
    content = "<a>" * 400 + "deep" + "</a>" * 400

    text = render(content, analysis_options=AnalysisOptions(max_depth=32))

    assert "deep" in text


# --- 18. malformed input ----------------------------------------------------


def test_malformed_xml_raises_so_the_caller_can_fall_back():
    with pytest.raises(XmlParseError):
        render("<not <valid xml")


def test_external_entities_are_not_resolved():
    """XXE: ElementTree refuses the entity, so the document is treated as malformed."""
    content = '<?xml version="1.0"?><!DOCTYPE r [<!ENTITY x SYSTEM "file:///etc/passwd">]><r>&x;</r>'

    with pytest.raises(XmlParseError):
        render(content)


def test_output_is_bounded_by_the_text_budget():
    from backend.plugins.parse_source.xml_markdown import RenderOptions

    content = "<doc>" + "".join(f"<n>{'x' * 200}</n>" for _ in range(200)) + "</doc>"

    text = render(content, render_options=RenderOptions(max_text_budget=2_000))

    assert len(text) < 10_000
    assert text.endswith("*[output truncated]*")


# --- 19. Estonian legal act regression -------------------------------------


def test_legal_act_renders_chapter_and_section_headings():
    text = render(_legal_fixture())

    assert text.startswith("# Ports Act")
    assert "### peatykk — 2 Water traffic safety requirements" in text
    assert "#### paragrahv — § 4. Waters and entrances" in text


def test_legal_act_renders_clauses_as_list_items():
    text = render(_legal_fixture())

    assert "- **alampunkt:** 1) enabling berthing of water craft;" in text
    assert "- **loige:** (2) A port authority shall ensure the depths" in text


def test_generic_modules_contain_no_juurakt_vocabulary():
    """Schema knowledge must live only in the profile module."""
    package = Path("backend/plugins/parse_source/xml_markdown")
    generic = [path for path in package.rglob("*.py") if "profiles" not in path.parts]
    assert generic, "expected generic modules to scan"

    vocabulary = ("peatykk", "paragrahv", "loige", "sisuTekst", "tavatekst", "pealkiri")
    for path in generic:
        source = path.read_text(encoding="utf-8")
        for term in vocabulary:
            assert term not in source, f"{path} references {term}"


# --- cross-cutting invariants ----------------------------------------------


def _xml_text_segments(content: str) -> list[str]:
    """Every non-blank text run in the source, normalized, in document order."""
    root = ElementTree.fromstring(content)
    segments: list[str] = []
    for element in root.iter():
        for raw in (element.text, element.tail):
            if raw and raw.strip():
                segments.append(" ".join(raw.split()))
    return segments


_MARKDOWN_SYNTAX = re.compile(r"[#*`|>\-]+|\[|\]|\(|\)")


def _strip_markdown(text: str) -> str:
    return " ".join(_MARKDOWN_SYNTAX.sub(" ", text).split())


@pytest.mark.parametrize("content", ALL_FIXTURES)
def test_meaningful_text_is_never_lost(content: str):
    """Every multi-word source segment survives into the rendered markdown."""
    rendered = _strip_markdown(render(content))

    for segment in _xml_text_segments(content):
        if len(segment.split()) < 2:
            # Single tokens are ordinals, which deduplicate by design.
            continue
        assert _strip_markdown(segment) in rendered, segment


@pytest.mark.parametrize("content", ALL_FIXTURES)
def test_text_order_is_preserved(content: str):
    """Source text segments form an ordered subsequence of the output."""
    rendered = _strip_markdown(render(content))

    cursor = 0
    for segment in _xml_text_segments(content):
        if len(segment.split()) < 2:
            continue
        found = rendered.find(_strip_markdown(segment), cursor)
        assert found >= cursor, f"out of order: {segment}"
        cursor = found


@pytest.mark.parametrize("content", ALL_FIXTURES + [None])
def test_no_empty_headings_are_generated(content: str | None):
    text = render(content if content is not None else _legal_fixture())

    for line in text.splitlines():
        if line.startswith("#"):
            assert line.strip("# ").strip(), f"empty heading: {line!r}"


@pytest.mark.parametrize("content", ALL_FIXTURES + [None])
def test_rendering_is_deterministic(content: str | None):
    source = content if content is not None else _legal_fixture()

    assert render(source) == render(source)


def test_title_is_never_duplicated():
    text = render(_legal_fixture())

    assert text.count("Ports Act") == 1


def test_attribute_only_data_is_never_lost():
    for content in (ATTRIBUTE_ONLY, DATA_ATTRIBUTES):
        text = render(content)
        root = ElementTree.fromstring(content)
        for element in root.iter():
            for name, value in element.attrib.items():
                if "schemaLocation" in name or name == "id":
                    continue
                assert value in text, f"{name}={value}"
