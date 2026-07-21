"""XML format parser: renders arbitrary XML as structured markdown.

The parser itself is deliberately thin. All of the work — safe parsing,
structural analysis and markdown rendering — lives in
:mod:`backend.plugins.parse_source.xml_markdown`, which is schema-agnostic: it
classifies nodes by *shape* (child composition, text weight, sibling repetition,
attribute content) rather than by any vocabulary, so an Estonian legal act, an
Atom feed and a hand-rolled export all render through the same rules.

Documents belonging to a schema with conventions the generic algorithm cannot
infer can register a rendering profile; profiles are resolved from the root
element's namespace and discovered automatically, so no vocabulary is named
here. See :mod:`backend.plugins.parse_source.xml_markdown.profiles`.

Malformed input falls back to the raw text, matching the previous behavior and
keeping a document that merely failed to parse from disappearing entirely.
"""

from __future__ import annotations

from backend.plugins.parse_source.formats.base import FormatParser, FormatParserConfig
from backend.plugins.parse_source.xml_markdown import (
    XmlParseError,
    render_xml_to_markdown,
)
from backend.shared.content_type import APPLICATION_XML, TEXT_XML


class XmlFormatParser(FormatParser):
    config = FormatParserConfig(
        name="xml",
        label="XML",
        content_types=(APPLICATION_XML, TEXT_XML),
        output_format="markdown",
    )

    def parse(self, content: str, url: str = "") -> str:
        try:
            return render_xml_to_markdown(content)
        except XmlParseError:
            return (content or "").strip()
