"""Mixed-content rendering: inline elements become inline markdown.

An element inside prose (``<p>see <em>note</em> 3<sup>1</sup></p>``) is not a
section, no matter how many children it has. This module renders such subtrees
to a single line of markdown, preserving order, boundary spaces and — for
elements it has no mapping for — the content itself.

The mapping is data, not control flow, so a profile can extend or replace it for
a schema with its own inline vocabulary. Names in :data:`DEFAULT_INLINE_STYLES`
are conventional XML/HTML ones, used purely as a fallback hint.
"""

from __future__ import annotations

from enum import StrEnum

from backend.plugins.parse_source.xml_markdown.model import NodeShape, TextRun, XmlNode
from backend.plugins.parse_source.xml_markdown.text import tidy_inline

# Unicode has real superscript/subscript digits, which read better than markup
# and survive tokenization; anything else falls back to explicit HTML.
_SUPERSCRIPT_DIGITS = str.maketrans("0123456789+-=()n", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ")
_SUBSCRIPT_DIGITS = str.maketrans("0123456789+-=()", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎")


class InlineStyle(StrEnum):
    """How an inline element's content is decorated."""

    PLAIN = "plain"
    EMPHASIS = "emphasis"
    STRONG = "strong"
    CODE = "code"
    SUPERSCRIPT = "superscript"
    SUBSCRIPT = "subscript"
    LINK = "link"
    LINE_BREAK = "line_break"


DEFAULT_INLINE_STYLES: dict[str, InlineStyle] = {
    "em": InlineStyle.EMPHASIS,
    "i": InlineStyle.EMPHASIS,
    "italic": InlineStyle.EMPHASIS,
    "strong": InlineStyle.STRONG,
    "b": InlineStyle.STRONG,
    "bold": InlineStyle.STRONG,
    "code": InlineStyle.CODE,
    "tt": InlineStyle.CODE,
    "kbd": InlineStyle.CODE,
    "samp": InlineStyle.CODE,
    "sup": InlineStyle.SUPERSCRIPT,
    "superscript": InlineStyle.SUPERSCRIPT,
    "sub": InlineStyle.SUBSCRIPT,
    "subscript": InlineStyle.SUBSCRIPT,
    "a": InlineStyle.LINK,
    "link": InlineStyle.LINK,
    "br": InlineStyle.LINE_BREAK,
    "lb": InlineStyle.LINE_BREAK,
    "linebreak": InlineStyle.LINE_BREAK,
    "span": InlineStyle.PLAIN,
}

_LINK_TARGET_NAMES = ("href", "xlink:href", "url", "uri", "target")


def render_inline(node: XmlNode, styles: dict[str, InlineStyle]) -> str:
    """Render *node*'s mixed content as one line of inline markdown."""
    return tidy_inline(_render_children(node, styles))


def _render_children(node: XmlNode, styles: dict[str, InlineStyle]) -> str:
    parts: list[str] = []
    for item in node.content:
        if isinstance(item, TextRun):
            parts.append(item.text)
        else:
            parts.append(_render_element(item, styles))
    return "".join(parts)


def _render_element(node: XmlNode, styles: dict[str, InlineStyle]) -> str:
    style = styles.get(node.tag.lower())

    if style is InlineStyle.LINE_BREAK:
        # A markdown hard break: a bare newline would be re-joined as one line.
        return "  \n"

    inner = _render_children(node, styles)

    if not inner.strip():
        # An element with no text still carried meaning by being there; drop it
        # only when it is a known decoration with nothing to decorate.
        if style in (None, InlineStyle.PLAIN):
            return _self_closing_marker(node)
        return ""

    if style is InlineStyle.LINK:
        return (
            f"[{inner.strip()}]({_link_target(node)})" if _link_target(node) else inner
        )
    if style is InlineStyle.SUPERSCRIPT:
        return _translate(inner, _SUPERSCRIPT_DIGITS, "sup")
    if style is InlineStyle.SUBSCRIPT:
        return _translate(inner, _SUBSCRIPT_DIGITS, "sub")
    if style is InlineStyle.EMPHASIS:
        return _wrap(inner, "*")
    if style is InlineStyle.STRONG:
        return _wrap(inner, "**")
    if style is InlineStyle.CODE:
        return _wrap(inner, "`")
    # Unknown wrapper: its content is real text and must survive untouched.
    return inner


def _self_closing_marker(node: XmlNode) -> str:
    """Represent an empty, unmapped element so it does not vanish silently."""
    if node.attributes:
        rendered = " ".join(
            f'{key}="{value}"' for key, value in node.attributes.items()
        )
        return f"<{node.display_name} {rendered}/>"
    return f"<{node.display_name}/>"


def _wrap(inner: str, marker: str) -> str:
    """Apply *marker* to the text, keeping boundary spaces outside the markup.

    ``* bold *`` is not emphasis in markdown; the spaces have to stay outside.
    """
    lead = " " if inner[:1].isspace() else ""
    trail = " " if inner[-1:].isspace() else ""
    return f"{lead}{marker}{inner.strip()}{marker}{trail}"


def _translate(inner: str, table: dict[int, str], tag: str) -> str:
    stripped = inner.strip()
    translated = stripped.translate(table)
    if translated != stripped or all(
        character in table.values() for character in translated
    ):
        return translated
    return f"<{tag}>{stripped}</{tag}>"


def _link_target(node: XmlNode) -> str:
    for name in _LINK_TARGET_NAMES:
        value = node.attributes.get(name)
        if value:
            return value
    return ""


def is_inline_candidate(node: XmlNode, styles: dict[str, InlineStyle]) -> bool:
    """Return whether *node* is decoration inside prose rather than structure."""
    if node.tag.lower() in styles:
        return True
    return node.shape in (
        NodeShape.SCALAR_FIELD,
        NodeShape.EMPTY,
        NodeShape.MIXED_BLOCK,
    )
