"""Stage 1: parse XML into an ``ElementTree`` root plus namespace prefixes.

Security posture (verified against CPython 3.11's ``xml.etree.ElementTree``):

* **External entities are never resolved.** ``ElementTree`` does not install an
  external entity handler, so ``<!ENTITY x SYSTEM "file:///etc/passwd">`` fails
  with ``ParseError: undefined entity`` rather than reading the file. XXE and
  SSRF via entities are therefore not reachable, and such a document takes the
  malformed-input path.
* **Internal entity expansion is bounded by output budget, not forbidden.**
  Expat does expand internal entities, so a "billion laughs" document expands in
  memory. Rather than rejecting every DTD (which would break legitimate
  documents), the renderer enforces an explicit character budget — see
  :data:`MAX_TEXT_BUDGET` in :mod:`.render` — and truncates deterministically.
* **Comments, processing instructions and the DTD are dropped**, which is
  ``ElementTree``'s default ``TreeBuilder`` behavior and matches the goal of
  emitting readable prose.

Both the tree and the document's declared namespace prefixes come from a single
pull-parser pass, so prefixes survive Clark notation without a second parse.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from xml.etree import ElementTree


class XmlParseError(Exception):
    """Raised when *content* is not well-formed XML."""


@dataclass(frozen=True)
class ParsedXml:
    """A parsed document: its root element and declared namespace prefixes."""

    root: ElementTree.Element
    declared_prefixes: dict[str, str] = field(default_factory=dict)


def parse_document(content: str) -> ParsedXml:
    """Parse *content*, capturing namespace declarations in the same pass.

    Raises :class:`XmlParseError` for malformed input (including documents that
    reference undeclared or external entities).
    """
    parser = ElementTree.XMLPullParser(events=("start-ns", "end"))
    declared: dict[str, str] = {}
    root: ElementTree.Element | None = None

    # A pull parser stores some errors (an undefined or external entity among
    # them) and re-raises them from `read_events`, not from `feed`/`close`, so
    # the whole drain has to sit inside the guard.
    try:
        parser.feed(content)
        parser.close()
        for event, payload in parser.read_events():
            if event == "start-ns":
                prefix, uri = payload
                # First declaration wins: an inner redeclaration of the same
                # URI must not change how the document is labelled overall.
                if uri not in declared:
                    declared[uri] = prefix
            else:
                # "end" events arrive innermost-first, so the last is the root.
                root = payload
    except ElementTree.ParseError as exc:
        raise XmlParseError(str(exc)) from exc

    if root is None:
        raise XmlParseError("document contains no root element")
    return ParsedXml(root=root, declared_prefixes=declared)
