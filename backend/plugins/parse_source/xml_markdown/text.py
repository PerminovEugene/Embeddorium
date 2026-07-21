"""Whitespace normalization that distinguishes source layout from real text.

XML documents are usually pretty-printed, so most whitespace between elements is
indentation rather than content. Collapsing *every* text node with
``" ".join(text.split())`` destroys the difference: it eats paragraph breaks and
the single spaces that separate inline fragments (``Alpha <b>bold</b> tail.``
becomes ``Alphaboldtail.`` once the runs are concatenated).

The rule used throughout this package: a whitespace-only run that contains a
newline is source indentation and carries no meaning; a whitespace-only run
without a newline is a real separator and collapses to one space. The same test
is applied to the leading and trailing edges of non-blank runs, so boundary
spaces around inline elements survive while indentation does not.
"""

from __future__ import annotations

import re

# A blank line (optionally with indentation on it) separates paragraphs inside a
# single text node. Applied to text content only — never to XML markup.
_PARAGRAPH_BREAK = re.compile(r"\n[ \t]*\n")

# Punctuation that must not be preceded by a space once inline fragments are
# joined. Kept deliberately small and script-neutral.
_SPACE_BEFORE_PUNCTUATION = re.compile(r" +([,.;:!?)\]}»…])")
_SPACE_AFTER_OPENING = re.compile(r"([(\[{«]) +")


def is_blank(text: str) -> bool:
    """Return whether *text* holds no non-whitespace characters."""
    return not text.strip()


def is_layout_whitespace(text: str) -> bool:
    """Return whether *text* is pretty-printing indentation rather than content.

    Whitespace containing a newline sits between block elements in a formatted
    document; whitespace without one separates inline fragments on a line.
    """
    return is_blank(text) and "\n" in text


def collapse(text: str) -> str:
    """Collapse every whitespace run in *text* to a single space."""
    return " ".join(text.split())


def normalize_inline_run(raw: str) -> str:
    """Normalize one text run for inclusion in a mixed-content paragraph.

    Interior whitespace collapses; the leading and trailing edges collapse to a
    single space only when they are genuine separators rather than indentation.
    """
    if not raw:
        return ""
    if is_blank(raw):
        return "" if "\n" in raw else " "

    head = raw[: len(raw) - len(raw.lstrip())]
    tail = raw[len(raw.rstrip()) :]
    return f"{_edge_space(head)}{collapse(raw)}{_edge_space(tail)}"


def _edge_space(edge: str) -> str:
    return "" if not edge or "\n" in edge else " "


def normalize_block_text(raw: str) -> str:
    """Normalize a standalone text block, keeping blank-line paragraph breaks."""
    paragraphs = (collapse(part) for part in _PARAGRAPH_BREAK.split(raw))
    return "\n\n".join(part for part in paragraphs if part)


def tidy_inline(text: str) -> str:
    """Clean up spacing artifacts left by joining inline fragments.

    Joining runs at element boundaries can leave a space before closing
    punctuation (``bold .``) or after an opening bracket. Both are artifacts of
    the source layout, never of the text itself.
    """
    text = _SPACE_BEFORE_PUNCTUATION.sub(r"\1", text)
    text = _SPACE_AFTER_OPENING.sub(r"\1", text)
    return text.strip()
