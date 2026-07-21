"""Stage 2: turn a parsed tree into a classified :class:`XmlDocument`.

The classifier answers one question per node — *what structural role does this
play?* — using shape alone: child composition, text weight, sibling repetition
and attribute content. It never consults a schema's vocabulary, so the same
rules serve an Estonian legal act, an Atom feed and a hand-rolled export.

The decision order below matters; each test assumes the earlier ones failed.

1. **Leaf** — no element children. Text makes it a ``SCALAR_FIELD``, retained
   attributes make it ``ATTRIBUTE_ONLY``, neither makes it ``EMPTY``.
2. **Reducible** — a chain of single children ending in text, carrying no
   attributes and no branching, *is* that text: ``<a><b>x</b></a>`` is the
   value ``x`` labelled ``a``. This is what dissolves technical wrapper towers
   (``<body><content><text>…``) without naming any of them.
3. **Mixed block** — the node has its own text interleaved with children and
   every child is inline-ish. Prose, never a heading, however deeply nested.
4. **Table** — see :mod:`.tables`.
5. **Collection** — every child is a repeated compact sibling.
6. **Wrapper** — a single complex child, no text and no attributes of its own,
   so the node contributes no boundary a reader would miss.
7. **Record** — children are predominantly scalar fields, or the subtree is too
   light to be worth a heading.
8. **Section** — anything left: real structure, and a genuine chunk boundary.

Repeated *runs* of same-tag compact siblings are marked ``LIST_ITEM`` even
inside an otherwise heterogeneous parent, which is what turns numbered clauses
into list items instead of a stack of headings.
"""

from __future__ import annotations

from dataclasses import dataclass
from xml.etree import ElementTree

from backend.plugins.parse_source.xml_markdown.attributes import (
    AttributePolicy,
    select_attributes,
)
from backend.plugins.parse_source.xml_markdown.model import (
    NodeShape,
    TextRun,
    XmlDocument,
    XmlNode,
)
from backend.plugins.parse_source.xml_markdown.names import (
    XML_NS,
    format_qualified_name,
    resolve_display_prefixes,
    split_qualified_tag,
)
from backend.plugins.parse_source.xml_markdown.parsing import ParsedXml
from backend.plugins.parse_source.xml_markdown.profiles import (
    GENERIC_PROFILE,
    RenderProfile,
)
from backend.plugins.parse_source.xml_markdown.tables import detect_table
from backend.plugins.parse_source.xml_markdown.text import (
    normalize_block_text,
    normalize_inline_run,
)

_XML_SPACE = f"{{{XML_NS}}}space"

# Element names that conventionally hold a document title. Used only by the
# generic title strategy, and only for a short scalar near the root.
_TITLE_NAMES = frozenset(
    {"title", "name", "heading", "headline", "label", "subject", "caption"}
)


@dataclass(frozen=True)
class AnalysisOptions:
    """Thresholds governing classification."""

    attribute_policy: AttributePolicy = AttributePolicy.SEMANTIC

    max_depth: int = 128
    """Depth past which subtrees are folded into a single text leaf, bounding
    recursion on pathological input."""

    section_min_text: int = 400
    """Subtree text below this is too light to justify its own heading, unless
    the node has several independent complex parts."""

    caption_max_length: int = 100
    """A leading scalar longer than this is content, not a label."""

    prose_min_length: int = 100
    """A scalar this long is a paragraph rather than a field value."""

    max_title_length: int = 200


def analyze(
    parsed: ParsedXml,
    *,
    options: AnalysisOptions | None = None,
    profile: RenderProfile = GENERIC_PROFILE,
) -> XmlDocument:
    """Build the classified document model for *parsed*."""
    options = options or AnalysisOptions()
    prefixes = resolve_display_prefixes(
        _collect_tags(parsed.root), parsed.declared_prefixes
    )

    root = _build(
        parsed.root, depth=0, prefixes=prefixes, options=options, profile=profile
    )
    root.shape = NodeShape.DOCUMENT

    # Title first: a node claimed as the document title must not also be
    # swallowed into a section caption further down.
    title = _extract_title(root, profile=profile, options=options)
    _assign_captions(root, options)
    return XmlDocument(root=root, title=title)


def _assign_captions(node: XmlNode, options: AnalysisOptions) -> None:
    """Attach heading/list-entry labels once the whole tree is classified.

    Captions are gated inside :func:`build_caption`, which only starts a run on
    a label-like child — so a record of ordinary fields keeps every one of them
    as its own labelled line.
    """
    if node.shape in (NodeShape.SECTION, NodeShape.LIST_ITEM, NodeShape.RECORD):
        node.caption = build_caption(node, options)
    for child in node.children:
        _assign_captions(child, options)


def _collect_tags(root: ElementTree.Element) -> list[str]:
    tags: list[str] = []
    for element in root.iter():
        tags.append(element.tag)
        tags.extend(element.attrib)
    return tags


# --- tree construction ------------------------------------------------------


def _build(
    element: ElementTree.Element,
    *,
    depth: int,
    prefixes: dict[str, str],
    options: AnalysisOptions,
    profile: RenderProfile,
    preformatted: bool = False,
) -> XmlNode:
    namespace, tag = split_qualified_tag(element.tag)
    preformatted = preformatted or element.get(_XML_SPACE) == "preserve"

    node = XmlNode(
        tag=tag,
        namespace=namespace,
        display_name=format_qualified_name(element.tag, prefixes),
        attributes=select_attributes(
            dict(element.attrib),
            policy=options.attribute_policy,
            prefixes=prefixes,
            ignored=profile.ignored_attributes,
        ),
        depth=depth,
        preformatted=preformatted,
    )

    if depth >= options.max_depth:
        # Pathologically deep input: fold the remainder into one text leaf
        # rather than recursing further.
        node.content = [TextRun(normalize_block_text("".join(element.itertext())))]
    else:
        node.content = _build_content(
            element,
            depth=depth,
            prefixes=prefixes,
            options=options,
            profile=profile,
            preformatted=preformatted,
        )

    node.text_length = sum(
        len(item.text) if isinstance(item, TextRun) else item.text_length
        for item in node.content
    )
    _classify(node, options=options, profile=profile)
    return node


def _build_content(
    element: ElementTree.Element,
    *,
    depth: int,
    prefixes: dict[str, str],
    options: AnalysisOptions,
    profile: RenderProfile,
    preformatted: bool,
) -> list[TextRun | XmlNode]:
    content: list[TextRun | XmlNode] = []
    _append_text(content, element.text, preformatted)
    for child in element:
        content.append(
            _build(
                child,
                depth=depth + 1,
                prefixes=prefixes,
                options=options,
                profile=profile,
                preformatted=preformatted,
            )
        )
        _append_text(content, child.tail, preformatted)
    return content


def _append_text(
    content: list[TextRun | XmlNode], raw: str | None, preformatted: bool
) -> None:
    if raw is None:
        return
    text = raw if preformatted else normalize_inline_run(raw)
    if text:
        content.append(TextRun(text))


# --- classification ---------------------------------------------------------


def _classify(
    node: XmlNode, *, options: AnalysisOptions, profile: RenderProfile
) -> None:
    if profile.classify is not None:
        override = profile.classify(node)
        if override is not None:
            node.shape = override
            return

    if node.is_leaf:
        node.shape = _classify_leaf(node)
        return

    _harmonize_runs(node)
    _mark_repeated_runs(node)

    reduced = _reduce_to_scalar(node)
    if reduced is not None:
        node.shape = NodeShape.SCALAR_FIELD
        node.scalar_value = reduced
        return

    if _is_mixed_content(node, profile):
        node.shape = NodeShape.MIXED_BLOCK
        return

    if detect_table(node) is not None:
        node.shape = NodeShape.TABLE
        return

    children = node.children
    if all(child.shape is NodeShape.LIST_ITEM for child in children):
        node.shape = NodeShape.COLLECTION
        return

    if _is_wrapper(node):
        node.shape = NodeShape.WRAPPER
        return

    node.shape = (
        NodeShape.SECTION if _deserves_heading(node, options) else NodeShape.RECORD
    )


def _classify_leaf(node: XmlNode) -> NodeShape:
    if node.has_direct_text:
        return NodeShape.SCALAR_FIELD
    return NodeShape.ATTRIBUTE_ONLY if node.attributes else NodeShape.EMPTY


def _reduce_to_scalar(node: XmlNode) -> str | None:
    """Return the text a single-child wrapper chain ultimately carries.

    Returns ``None`` when collapsing would lose something: a branch, an
    attribute, sibling text, or a namespace-distinct label on a non-trivial
    subtree.
    """
    if node.attributes or node.has_direct_text:
        return None
    children = node.children
    if len(children) != 1:
        return None

    child = children[0]
    if child.shape is NodeShape.SCALAR_FIELD:
        return child.value
    if child.shape in (NodeShape.EMPTY, NodeShape.ATTRIBUTE_ONLY):
        return None
    return _reduce_to_scalar(child)


def _is_mixed_content(node: XmlNode, profile: RenderProfile) -> bool:
    """Return whether *node* is prose with inline markup rather than structure."""
    if not node.has_direct_text:
        return False
    return all(
        child.tag.lower() in profile.inline_styles
        or child.shape
        in (NodeShape.SCALAR_FIELD, NodeShape.EMPTY, NodeShape.MIXED_BLOCK)
        for child in node.children
    )


def _is_wrapper(node: XmlNode) -> bool:
    if node.attributes or node.has_direct_text:
        return False
    complex_children = node.complex_children
    return len(node.children) == 1 and len(complex_children) == 1


def _deserves_heading(node: XmlNode, options: AnalysisOptions) -> bool:
    """Return whether *node* is a real chunk boundary rather than a small record.

    A heading is earned three ways, in decreasing order of reliability:

    * **structure** — the node contains *titled subdivisions*, i.e. children
      that themselves open with a number or a title. That is the signature of a
      hierarchy (chapters of sections, sections of clauses) and is what makes a
      node worth locating independently;
    * **breadth** — several independent complex parts. Consecutive repeated
      siblings count once: a list is one part, not N;
    * **weight** — enough prose beneath it that a reader would want to jump
      there directly.

    Structure is checked first because it does not depend on a length
    threshold, and thresholds classify neighbouring documents inconsistently.
    """
    if not node.complex_children:
        return False
    if any(is_titled(child) for child in node.complex_children):
        return True
    if _complex_unit_count(node) >= 2:
        return True
    return node.text_length >= options.section_min_text


def is_titled(node: XmlNode) -> bool:
    """Return whether *node* opens with its own number or title.

    This is the caption *precondition*, evaluated without consuming anything,
    so classification can ask "does this look like a titled division?" before
    captions are assigned.
    """
    for child in node.children:
        if child.effective_shape is not NodeShape.SCALAR_FIELD:
            return False
        return bool(_numbering_core(child.value)) or child.tag.lower() in _TITLE_NAMES
    return False


def _complex_unit_count(node: XmlNode) -> int:
    """Count complex children, collapsing each run of repeated siblings to one."""
    units = 0
    previous_key: tuple[str, str] | None = None
    for child in node.complex_children:
        key = (child.namespace, child.tag)
        if key != previous_key:
            units += 1
        previous_key = key
    return units


def _iter_runs(node: XmlNode):
    """Yield each maximal run of consecutive same-tag element children."""
    children = node.children
    index = 0
    while index < len(children):
        key = (children[index].namespace, children[index].tag)
        end = index
        while (
            end < len(children)
            and (
                children[end].namespace,
                children[end].tag,
            )
            == key
        ):
            end += 1
        yield children[index:end]
        index = end


def _harmonize_runs(node: XmlNode) -> None:
    """Give repeated siblings the same shape.

    Text weight varies between siblings, so one chapter can clear the heading
    threshold while its neighbour does not. Rendering the first as a bullet and
    the second as a heading is worse than either choice applied consistently, so
    a run in which any member earned a heading promotes the whole run.
    """
    for run in _iter_runs(node):
        if len(run) >= 2 and any(child.shape is NodeShape.SECTION for child in run):
            for child in run:
                if child.shape is NodeShape.RECORD:
                    child.shape = NodeShape.SECTION


def _mark_repeated_runs(node: XmlNode) -> None:
    """Mark runs of repeated compact siblings as list items.

    The previous shape is kept in ``base_shape``: being a list entry describes
    the node's position among its siblings, not what it contains.
    """
    for run in _iter_runs(node):
        if len(run) >= 2 and all(_is_compact(child) for child in run):
            for child in run:
                if child.shape is not NodeShape.LIST_ITEM:
                    child.base_shape = child.shape
                child.shape = NodeShape.LIST_ITEM


def _is_compact(node: XmlNode) -> bool:
    """Return whether *node* can render as one list entry rather than a section."""
    return node.shape in (
        NodeShape.SCALAR_FIELD,
        NodeShape.RECORD,
        NodeShape.MIXED_BLOCK,
        NodeShape.ATTRIBUTE_ONLY,
        NodeShape.EMPTY,
        NodeShape.LIST_ITEM,
    )


# --- captions ---------------------------------------------------------------


def build_caption(node: XmlNode, options: AnalysisOptions) -> str:
    """Build a heading label from *node*'s leading label-like scalar children.

    The run has to *start* like a label — an ordinal, or a conventionally
    title-named element — otherwise a record of ordinary short fields would have
    its field names swallowed into a heading and lose every association. Once
    started, the run continues through short scalars and stops at the first
    piece of prose, which is body content rather than a label.

    Consumed children are marked so their text is never emitted twice.
    """
    children = [child for child in node.children if not child.consumed]
    consumed: list[XmlNode] = []

    # 1. The leading ordinals. These are labels by construction — a number in
    #    front of a body is numbering, never data worth its own field line.
    index = 0
    while index < len(children):
        child = children[index]
        if not _is_caption_scalar(child, options) or not _numbering_core(child.value):
            break
        consumed.append(child)
        index += 1

    # 2. At most one following heading-ish scalar: either conventionally named,
    #    or the last plain label before the node's body begins. Restricting this
    #    to one value is what stops a record of ordinary fields (`name`, `age`)
    #    from having its associations swallowed into a caption.
    if index < len(children) and _is_caption_scalar(children[index], options):
        child = children[index]
        if not _is_prose(child.value) and not any(c.isdigit() for c in child.value):
            named = child.tag.lower() in _TITLE_NAMES
            trailing = bool(consumed) and _is_last_scalar_before_body(children, index)
            if (named and _has_complex_child(node)) or trailing:
                consumed.append(child)

    if not consumed:
        return ""
    for child in consumed:
        child.consumed = True
    return " ".join(dedupe_numbering([child.value for child in consumed]))


def _is_caption_scalar(child: XmlNode, options: AnalysisOptions) -> bool:
    return (
        child.effective_shape is NodeShape.SCALAR_FIELD
        and bool(child.value)
        and len(child.value) <= options.caption_max_length
    )


def _is_last_scalar_before_body(children: list[XmlNode], index: int) -> bool:
    """Return whether *index* is the final scalar ahead of a complex child."""
    rest = children[index + 1 :]
    if not rest:
        return False
    return rest[0].effective_shape is not NodeShape.SCALAR_FIELD


def _has_complex_child(node: XmlNode) -> bool:
    return any(
        child.effective_shape
        not in (NodeShape.SCALAR_FIELD, NodeShape.EMPTY, NodeShape.ATTRIBUTE_ONLY)
        for child in node.children
    )


def _is_prose(value: str) -> bool:
    """Return whether *value* reads as body text rather than a label.

    Length alone is a poor test: a section title can be long, and ``§ 1.`` is a
    numbering label that happens to end in a period. A sentence is instead
    recognized by ending in terminal punctuation *while* carrying enough words
    to be a statement rather than an ordinal.
    """
    if len(value) >= 120:
        return True
    return len(value.split()) >= 3 and value.rstrip()[-1:] in ".!?;:"


def dedupe_numbering(values: list[str]) -> list[str]:
    """Drop redundant numbering, keeping the more decorated form.

    Schemas commonly carry a plain ordinal *and* a display form of the same
    number (``1`` beside ``§ 1.``), which would otherwise render as ``1 § 1.``.
    A short value is dropped when another, longer value repeats its digits *and*
    carries punctuation marking it as the display form — so a genuine pair like
    ``1`` and ``1999``, where neither is decorated, keeps both.
    """
    kept: list[str] = []
    for value in values:
        core = _numbering_core(value)
        if core and any(
            other is not value
            and len(other) > len(value)
            and core in _numbering_core(other)
            and _is_decorated(other)
            for other in values
        ):
            continue
        kept.append(value)
    return kept


def _numbering_core(value: str) -> str:
    """Return the digits-and-letters core of a short numbering-like value."""
    if len(value) > 20:
        return ""
    core = "".join(character for character in value if character.isalnum())
    return core if core and any(character.isdigit() for character in core) else ""


def _is_decorated(value: str) -> bool:
    """Return whether *value* carries display punctuation around its number."""
    return any(
        not character.isalnum() and not character.isspace() for character in value
    )


# --- title ------------------------------------------------------------------


def _extract_title(
    root: XmlNode, *, profile: RenderProfile, options: AnalysisOptions
) -> str:
    """Find the document title and mark its source node consumed."""
    node = (
        profile.find_title(root)
        if profile.find_title is not None
        else _generic_title_node(root, options)
    )
    if node is None:
        return ""

    title = node.value.strip()
    if not title or len(title) > options.max_title_length:
        return ""
    node.consumed = True
    return title


def _generic_title_node(root: XmlNode, options: AnalysisOptions) -> XmlNode | None:
    """Conservatively locate a title among the root's own scalar children.

    Only an explicitly title-named, short scalar directly beneath the root
    qualifies, and only when the root has real structure beneath it. A flat
    record like ``<person><name>Alice</name><age>32</age></person>`` is data,
    not a titled document: promoting ``name`` there would silently destroy the
    ``name`` → ``Alice`` association.
    """
    if not _has_complex_child(root):
        return None

    for child in root.children:
        if child.effective_shape is not NodeShape.SCALAR_FIELD:
            continue
        if child.tag.lower() not in _TITLE_NAMES:
            continue
        value = child.value.strip()
        if value and len(value) <= options.caption_max_length:
            return child
    return None


__all__ = ["AnalysisOptions", "analyze", "build_caption", "dedupe_numbering"]
