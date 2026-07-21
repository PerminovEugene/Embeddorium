"""The normalized document model that rendering consumes.

Rendering never walks ``ElementTree.Element`` directly. Between parsing and
markdown sits :class:`XmlNode`: a tree that has already resolved display names,
applied the attribute policy, normalized whitespace and — crucially — recorded a
:class:`NodeShape` for every node. Keeping analysis and rendering apart is what
lets shape decisions be unit-tested on their own and lets a profile override a
decision without reaching into the renderer.

``content`` holds the node's children *and* its text runs in document order, so
mixed content survives the trip. ``children`` is the element-only view of the
same list.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import StrEnum
from typing import TypeAlias


class NodeShape(StrEnum):
    """Structural role a node plays, independent of its schema vocabulary."""

    DOCUMENT = "document"
    """The root element."""

    SECTION = "section"
    """A container substantial enough to deserve a heading and be a chunk."""

    RECORD = "record"
    """A container whose children are predominantly scalar fields."""

    SCALAR_FIELD = "scalar_field"
    """A leaf carrying a value — rendered as ``- **name:** value``."""

    COLLECTION = "collection"
    """A container whose children repeat homogeneously."""

    LIST_ITEM = "list_item"
    """One entry of a :attr:`COLLECTION`."""

    TABLE = "table"
    """A collection of row-like children holding cell-like children."""

    MIXED_BLOCK = "mixed_block"
    """Prose with inline markup — never a heading, however nested."""

    WRAPPER = "wrapper"
    """A node adding no boundary of its own; collapsed into its child."""

    EMPTY = "empty"
    """No text, no children, no retained attributes."""

    ATTRIBUTE_ONLY = "attribute_only"
    """No text or children, but attributes carrying data."""


@dataclass(frozen=True)
class TextRun:
    """A run of character data between elements, already normalized."""

    text: str


Content: TypeAlias = "TextRun | XmlNode"

_SCALAR_SHAPES = (NodeShape.SCALAR_FIELD, NodeShape.EMPTY)


@dataclass
class XmlNode:
    """One analyzed element."""

    tag: str
    """Local name, without namespace."""

    namespace: str
    display_name: str
    """Name as rendered — qualified only when the document needs it."""

    attributes: dict[str, str] = field(default_factory=dict)
    """Attributes retained by the active policy, keyed by display name."""

    content: list[Content] = field(default_factory=list)
    """Children and text runs in document order."""

    depth: int = 0
    """Raw XML nesting depth. Heading level uses *semantic* depth instead."""

    shape: NodeShape = NodeShape.EMPTY

    base_shape: NodeShape | None = None
    """Shape held before the node was marked a list item, so a repeated scalar
    still renders as a value rather than as an empty entry."""

    preformatted: bool = False
    """``xml:space="preserve"`` applies to this subtree."""

    text_length: int = 0
    """Total normalized text in this subtree — the weight behind heading calls."""

    consumed: bool = False
    """Text already emitted as a heading, summary or title; do not repeat it."""

    caption: str = ""
    """Short label for a heading, drawn from leading scalar children."""

    scalar_value: str = ""
    """Value of a subtree that reduced to a single piece of text."""

    @property
    def effective_shape(self) -> NodeShape:
        """The shape driving rendering: list membership does not erase content.

        ``LIST_ITEM`` records *position*, not structure. A repeated scalar is
        still a scalar and must render its value; consumers that care about what
        a node contains ask for this rather than :attr:`shape`.
        """
        if self.shape is NodeShape.LIST_ITEM and self.base_shape is not None:
            return self.base_shape
        return self.shape

    @property
    def children(self) -> list[XmlNode]:
        return [item for item in self.content if isinstance(item, XmlNode)]

    @property
    def text_runs(self) -> list[TextRun]:
        return [item for item in self.content if isinstance(item, TextRun)]

    @property
    def direct_text(self) -> str:
        return "".join(run.text for run in self.text_runs)

    @property
    def has_direct_text(self) -> bool:
        return bool(self.direct_text.strip())

    @property
    def is_leaf(self) -> bool:
        return not self.children

    @property
    def scalar_children(self) -> list[XmlNode]:
        return [
            child for child in self.children if child.effective_shape in _SCALAR_SHAPES
        ]

    @property
    def complex_children(self) -> list[XmlNode]:
        """Children carrying structure. A repeated *scalar* is still a scalar,
        so list membership alone never makes a child count as complex."""
        return [
            child
            for child in self.children
            if child.effective_shape not in _SCALAR_SHAPES
        ]

    @property
    def value(self) -> str:
        """The scalar value this node carries, directly or via collapsed wrappers."""
        return self.scalar_value or self.direct_text.strip()

    @property
    def is_consumed(self) -> bool:
        """Whether this node's text was already emitted elsewhere.

        A node that collapsed a wrapper chain renders its descendant's text, so
        consuming that descendant (as a title, say) must silence this node too —
        otherwise the same words appear as both a heading and a field.
        """
        if self.consumed:
            return True
        if self.scalar_value:
            return any(child.is_consumed for child in self.children)
        return False


@dataclass(frozen=True)
class XmlDocument:
    """A fully analyzed document, ready to render."""

    root: XmlNode
    title: str = ""
    """Extracted once; the source node is marked consumed so it renders once."""
