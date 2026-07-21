"""Schema-agnostic XML → markdown rendering.

Three stages, each independently testable:

1. :mod:`.parsing` — safe parse to an element tree plus namespace prefixes;
2. :mod:`.analysis` — a classified :class:`~.model.XmlDocument` describing what
   each node *is* structurally;
3. :mod:`.render` — markdown emitted from that model.

Only :func:`render_xml_to_markdown` is needed by callers; the stages are public
so tests (and future schema profiles) can drive them individually.
"""

from __future__ import annotations

from backend.plugins.parse_source.xml_markdown.analysis import AnalysisOptions, analyze
from backend.plugins.parse_source.xml_markdown.attributes import AttributePolicy
from backend.plugins.parse_source.xml_markdown.model import (
    NodeShape,
    XmlDocument,
    XmlNode,
)
from backend.plugins.parse_source.xml_markdown.names import split_qualified_tag
from backend.plugins.parse_source.xml_markdown.parsing import (
    XmlParseError,
    parse_document,
)
from backend.plugins.parse_source.xml_markdown.profiles import (
    GENERIC_PROFILE,
    RenderProfile,
    profile_for,
)
from backend.plugins.parse_source.xml_markdown.render import (
    RenderOptions,
    render_markdown,
)


def build_document(
    content: str,
    *,
    options: AnalysisOptions | None = None,
    profile: RenderProfile | None = None,
) -> tuple[XmlDocument, RenderProfile]:
    """Parse and analyze *content*, resolving its rendering profile.

    Raises :class:`XmlParseError` when *content* is not well-formed XML.
    """
    parsed = parse_document(content)
    if profile is None:
        namespace, _ = split_qualified_tag(parsed.root.tag)
        profile = profile_for(namespace)
    return analyze(parsed, options=options, profile=profile), profile


def render_xml_to_markdown(
    content: str,
    *,
    analysis_options: AnalysisOptions | None = None,
    render_options: RenderOptions | None = None,
    profile: RenderProfile | None = None,
) -> str:
    """Render well-formed XML *content* as markdown.

    Raises :class:`XmlParseError` for malformed input; callers decide whether to
    fall back to the raw text.
    """
    document, resolved = build_document(
        content, options=analysis_options, profile=profile
    )
    return render_markdown(document, profile=resolved, options=render_options)


__all__ = [
    "AnalysisOptions",
    "AttributePolicy",
    "GENERIC_PROFILE",
    "NodeShape",
    "RenderOptions",
    "RenderProfile",
    "XmlDocument",
    "XmlNode",
    "XmlParseError",
    "analyze",
    "build_document",
    "parse_document",
    "profile_for",
    "render_markdown",
    "render_xml_to_markdown",
]
