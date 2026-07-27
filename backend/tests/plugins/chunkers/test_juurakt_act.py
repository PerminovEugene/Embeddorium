"""Tests for the custom Estonian-act (Juurakt) chunker.

Covers the section-splitting contract on crafted markdown plus an end-to-end
pass over a real act fixture rendered by the XML parser + Juurakt profile.
"""

from __future__ import annotations

from pathlib import Path

from backend.plugins.chunkers.base import ChunkInput
from backend.plugins.chunkers.custom.juurakt_act import (
    CHUNK_ACT_SECTION,
    JuuraktActChunker,
)
from backend.plugins.chunkers.registry import get_chunker_class
from backend.plugins.parse_source.formats.xml import XmlFormatParser

FIXTURES = Path(__file__).parent.parent.parent / "parsers" / "fixtures"

_MARKDOWN = """# Ports Act

## metaandmed

- **valjaandja:** Riigikogu

## sisu

### peatykk — 1 GENERAL PROVISIONS

#### paragrahv — § 1. Scope

- **loige:** (1) This Act regulates ports.

#### paragrahv — § 2. Definitions

- **loige:** (1) A port is a body of water.

### peatykk — 2 SAFETY

#### paragrahv — § 3. Requirements

- **loige:** (1) A port shall have waters.
"""


def _chunk(text: str, **settings):
    return JuuraktActChunker(settings).chunk(ChunkInput(text=text))


def test_is_discovered_by_the_registry():
    assert get_chunker_class("juurakt_act") is JuuraktActChunker


def test_one_chunk_per_section():
    chunks = _chunk(_MARKDOWN)
    assert len(chunks) == 3
    assert all(c.chunk_type == CHUNK_ACT_SECTION for c in chunks)


def test_context_prefix_carries_act_and_chapter():
    chunks = _chunk(_MARKDOWN, include_context=True)
    first = chunks[0]
    assert first.text.startswith("Ports Act")
    assert "peatykk — 1 GENERAL PROVISIONS" in first.text
    assert "§ 1. Scope" in first.text
    # The section from chapter 2 carries chapter 2, not chapter 1.
    assert "SAFETY" in chunks[2].text


def test_context_can_be_disabled():
    chunks = _chunk(_MARKDOWN, include_context=False)
    assert chunks[0].text.startswith("#### paragrahv — § 1. Scope")
    assert "Ports Act" not in chunks[0].text


def test_metadata_records_section_chapter_and_act():
    meta = _chunk(_MARKDOWN)[1].metadata
    assert meta["section"] == "paragrahv — § 2. Definitions"
    assert meta["act_title"] == "Ports Act"
    assert meta["chapter"] == "peatykk — 1 GENERAL PROVISIONS"


def test_empty_input_returns_no_chunks():
    assert _chunk("   ") == []


def test_non_act_markdown_falls_back_to_single_chunk():
    chunks = _chunk("# Some doc\n\nJust prose, no sections.")
    assert len(chunks) == 1
    assert "Just prose" in chunks[0].text


def test_end_to_end_on_real_act_fixture():
    xml = (FIXTURES / "ports_act_sample.xml").read_text(encoding="utf-8")
    markdown = XmlFormatParser().parse(xml)

    chunks = JuuraktActChunker({"include_context": True}).chunk(
        ChunkInput(text=markdown, raw_content=xml, parser_output_format="markdown")
    )

    assert chunks, "expected section chunks from a real act"
    assert all(c.chunk_type == CHUNK_ACT_SECTION for c in chunks)
    assert all("Ports Act" in c.text for c in chunks)
    assert any("Waters and entrances" in c.text for c in chunks)
