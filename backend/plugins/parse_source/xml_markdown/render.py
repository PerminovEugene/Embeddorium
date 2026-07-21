"""Stage 3: render the classified model as markdown.

Heading depth tracks *semantic* depth, not XML nesting: collapsed wrappers and
records cost nothing, so a document buried ten elements deep still starts at
``#``. Past the six levels markdown defines, hierarchy continues as bold
breadcrumb labels (``**body › chapter › section**``) so deeper levels stay
distinguishable instead of piling onto ``######``.

Every rendering decision that could drop text is deliberate and narrow: text is
skipped only when a node is marked ``consumed``, meaning it was already emitted
as the document title or a section caption.
"""

from __future__ import annotations

from dataclasses import dataclass

from backend.plugins.parse_source.xml_markdown.inline import render_inline
from backend.plugins.parse_source.xml_markdown.model import (
    NodeShape,
    TextRun,
    XmlDocument,
    XmlNode,
)
from backend.plugins.parse_source.xml_markdown.profiles import (
    GENERIC_PROFILE,
    RenderProfile,
)
from backend.plugins.parse_source.xml_markdown.tables import (
    detect_table,
    render_ragged_table,
    render_table,
)
from backend.plugins.parse_source.xml_markdown.text import normalize_block_text

MAX_HEADING_LEVEL = 6
BREADCRUMB_SEPARATOR = " › "

# Shapes that own their own block and must not be folded into a field list.
_STANDALONE_SHAPES = frozenset(
    {
        NodeShape.SECTION,
        NodeShape.WRAPPER,
        NodeShape.TABLE,
        NodeShape.COLLECTION,
        NodeShape.MIXED_BLOCK,
    }
)

# Shapes worth giving a heading to when they sit directly under the root. A
# scalar or attribute-only root child is a document-level field, not a division,
# so heading it would produce an empty section.
_PROMOTABLE_SHAPES = frozenset(
    {NodeShape.RECORD, NodeShape.COLLECTION, NodeShape.TABLE}
)

# Bounds output for pathological input — notably internal entity expansion,
# which expat performs and this package deliberately does not forbid.
MAX_TEXT_BUDGET = 4_000_000
TRUNCATION_MARKER = "\n\n*[output truncated]*"


@dataclass(frozen=True)
class RenderOptions:
    """Presentation knobs for the markdown stage."""

    max_heading_level: int = MAX_HEADING_LEVEL
    max_text_budget: int = MAX_TEXT_BUDGET
    indent: str = "  "


def render_markdown(
    document: XmlDocument,
    *,
    profile: RenderProfile = GENERIC_PROFILE,
    options: RenderOptions | None = None,
) -> str:
    """Render *document* to markdown."""
    return _Renderer(profile, options or RenderOptions()).render(document)


class _Renderer:
    def __init__(self, profile: RenderProfile, options: RenderOptions) -> None:
        self._profile = profile
        self._options = options
        self._budget = options.max_text_budget

    # --- entry point --------------------------------------------------------

    def render(self, document: XmlDocument) -> str:
        blocks: list[str] = []
        if document.title:
            blocks.append(f"# {document.title}")

        level = 2 if document.title else 1
        blocks.extend(
            self._render_children(document.root, level=level, path=(), promote=True)
        )

        rendered = "\n\n".join(block for block in blocks if block.strip())
        # A single block can exceed the budget on its own, so clamp the joined
        # output too: the budget must bound the result, not just the loop.
        limit = self._options.max_text_budget
        truncated = self._budget <= 0 or len(rendered) > limit
        if truncated:
            rendered = rendered[:limit] + TRUNCATION_MARKER
        return rendered.strip()

    # --- container traversal ------------------------------------------------

    def _render_children(
        self,
        node: XmlNode,
        *,
        level: int,
        path: tuple[str, ...],
        promote: bool = False,
    ) -> list[str]:
        """Render *node*'s content, grouping repeated siblings into lists.

        *promote* forces a heading for every complex child, used for the root's
        own children: they are the document's coarsest divisions and make the
        most useful chunk boundaries regardless of how light they are.
        """
        blocks: list[str] = []
        items = list(node.content)
        pending: list[XmlNode] = []

        def flush() -> None:
            """Emit buffered field-like children as one list, not one block each."""
            if pending:
                blocks.extend(
                    self._emit(self._as_block(self._field_lines(pending, depth=0)))
                )
                pending.clear()

        index = 0
        while index < len(items):
            item = items[index]

            if isinstance(item, TextRun):
                flush()
                text = normalize_block_text(item.text)
                if text:
                    blocks.append(text)
                index += 1
                continue

            if item.shape is NodeShape.LIST_ITEM:
                flush()
                end = index
                while end < len(items) and self._continues_run(items[end], item):
                    end += 1
                run = [
                    entry for entry in items[index:end] if isinstance(entry, XmlNode)
                ]
                blocks.extend(self._render_run(run, level=level, path=path))
                index = end
                continue

            if (
                (promote and item.shape in _PROMOTABLE_SHAPES)
                or item.shape in _STANDALONE_SHAPES
                or self._is_preformatted_block(item)
            ):
                flush()
                blocks.extend(
                    self._render_node(item, level=level, path=path, promote=promote)
                )
                index += 1
                continue

            pending.append(item)
            index += 1

        flush()
        return blocks

    @staticmethod
    def _continues_run(candidate: object, first: XmlNode) -> bool:
        return (
            isinstance(candidate, XmlNode)
            and candidate.shape is NodeShape.LIST_ITEM
            and (candidate.tag, candidate.namespace) == (first.tag, first.namespace)
        )

    def _render_node(
        self,
        node: XmlNode,
        *,
        level: int,
        path: tuple[str, ...],
        promote: bool = False,
    ) -> list[str]:
        if self._budget <= 0:
            return []
        if node.shape is NodeShape.EMPTY:
            return []
        if node.is_consumed:
            return []

        if node.shape is NodeShape.WRAPPER:
            return self._render_wrapper(node, level=level, path=path, promote=promote)
        if node.shape is NodeShape.SECTION:
            return self._render_section(node, level=level, path=path)
        if promote and node.shape in _PROMOTABLE_SHAPES:
            # A direct child of the root is a top-level division of the
            # document and the most useful chunk boundary it offers, however
            # light its content is.
            return self._render_promoted(node, level=level, path=path)
        if node.shape is NodeShape.TABLE:
            return self._render_table(node)
        if node.shape is NodeShape.COLLECTION:
            return self._render_run(node.children, level=level, path=path)
        if node.shape is NodeShape.MIXED_BLOCK:
            return self._emit([render_inline(node, self._profile.inline_styles)])
        if self._is_preformatted_block(node):
            return self._emit([f"**{node.display_name}:**", f"```\n{node.value}\n```"])
        return self._emit(self._as_block(self._field_lines([node], depth=0)))

    @staticmethod
    def _is_preformatted_block(node: object) -> bool:
        """Whitespace-significant multi-line text needs a fence, not a bullet."""
        return (
            isinstance(node, XmlNode)
            and node.preformatted
            and node.effective_shape is NodeShape.SCALAR_FIELD
            and "\n" in node.value
        )

    def _render_wrapper(
        self,
        node: XmlNode,
        *,
        level: int,
        path: tuple[str, ...],
        promote: bool,
    ) -> list[str]:
        """Render straight through a wrapper: it contributes no boundary."""
        return self._render_children(node, level=level, path=path, promote=promote)

    # --- sections -----------------------------------------------------------

    def _render_section(
        self, node: XmlNode, *, level: int, path: tuple[str, ...]
    ) -> list[str]:
        label = self._section_label(node)
        child_path = (*path, label)
        blocks = self._emit([self._heading(label, level=level, path=child_path)])
        blocks.extend(self._emit(self._attribute_lines(node)))
        blocks.extend(self._render_children(node, level=level + 1, path=child_path))
        return blocks

    def _section_label(self, node: XmlNode) -> str:
        override = (
            self._profile.section_label(node)
            if self._profile.section_label is not None
            else None
        )
        if override:
            return override
        return (
            f"{node.display_name} — {node.caption}"
            if node.caption
            else node.display_name
        )

    def _heading(self, label: str, *, level: int, path: tuple[str, ...]) -> str:
        if level <= self._options.max_heading_level:
            return f"{'#' * level} {label}"
        # Past markdown's six levels, keep depth legible as a breadcrumb rather
        # than flattening every deeper node onto an identical `######`.
        return f"**{BREADCRUMB_SEPARATOR.join(path)}**"

    # --- records and fields -------------------------------------------------

    def _render_promoted(
        self, node: XmlNode, *, level: int, path: tuple[str, ...]
    ) -> list[str]:
        """Render a non-section node under a heading of its own."""
        label = self._section_label(node)
        child_path = (*path, label)
        blocks = self._emit([self._heading(label, level=level, path=child_path)])
        blocks.extend(self._emit(self._attribute_lines(node)))

        if node.shape is NodeShape.TABLE:
            blocks.extend(self._table_blocks(node))
        elif node.shape is NodeShape.COLLECTION:
            blocks.extend(
                self._render_run(node.children, level=level + 1, path=child_path)
            )
        else:
            # Route through the normal traversal so prose children stay
            # paragraphs and only field-like children collapse into a list.
            blocks.extend(self._render_children(node, level=level + 1, path=child_path))
        return blocks

    @staticmethod
    def _as_block(lines: list[str]) -> list[str]:
        """Join field lines into one markdown block, not one block per line."""
        return ["\n".join(lines)] if lines else []

    def _field_lines(self, nodes: list[XmlNode], *, depth: int) -> list[str]:
        """Render *nodes* as an indented ``- **label:** value`` list."""
        pad = self._options.indent * depth
        lines: list[str] = []
        for node in nodes:
            if node.is_consumed:
                continue
            if node.effective_shape is NodeShape.EMPTY:
                continue

            if node.effective_shape is NodeShape.WRAPPER:
                lines.extend(self._field_lines(node.children, depth=depth))
                continue

            label = node.display_name
            shape = node.effective_shape
            if shape is NodeShape.SCALAR_FIELD:
                lines.append(f"{pad}- **{label}:** {node.value}{self._suffix(node)}")
                continue
            if shape is NodeShape.ATTRIBUTE_ONLY:
                lines.append(f"{pad}- **{label}:** {self._attribute_text(node)}")
                continue
            if shape is NodeShape.MIXED_BLOCK:
                inline = render_inline(node, self._profile.inline_styles)
                lines.append(f"{pad}- **{label}:** {inline}")
                continue
            if shape is NodeShape.TABLE:
                lines.append(f"{pad}- **{label}:**")
                lines.extend(self._nested_table_lines(node, depth=depth + 1))
                continue

            lines.extend(
                self._composite_field_lines(node, label=label, pad=pad, depth=depth)
            )
        return lines

    def _composite_field_lines(
        self, node: XmlNode, *, label: str, pad: str, depth: int
    ) -> list[str]:
        """Render a record/collection/section field, inlining the simple case.

        A record that reduces to a caption plus one remaining value belongs on a
        single line (``- **clause:** (1) The Act applies …``); anything richer
        gets a label line and nested children.
        """
        remaining = [
            child
            for child in node.children
            if not child.is_consumed and child.shape is not NodeShape.EMPTY
        ]
        caption = node.caption

        if (
            len(remaining) == 1
            and remaining[0].effective_shape is NodeShape.SCALAR_FIELD
        ):
            value = " ".join(part for part in (caption, remaining[0].value) if part)
            return [f"{pad}- **{label}:** {value}{self._suffix(node)}"]
        if not remaining and caption:
            return [f"{pad}- **{label}:** {caption}{self._suffix(node)}"]

        head = (
            f"{pad}- **{label}:** {caption}".rstrip()
            if caption
            else f"{pad}- **{label}:**"
        )
        return [
            head + self._suffix(node),
            *self._field_lines(remaining, depth=depth + 1),
        ]

    def _run_label(self, run: list[XmlNode]) -> str:
        return run[0].display_name

    def _render_run(
        self, run: list[XmlNode], *, level: int, path: tuple[str, ...]
    ) -> list[str]:
        """Render a run of repeated siblings as one markdown list."""
        if not run:
            return []
        label = self._run_label(run)

        if all(item.effective_shape is NodeShape.MIXED_BLOCK for item in run):
            # Mixed content is prose; its wrapper tag is a formatting detail,
            # so these render as paragraphs rather than labelled bullets.
            return self._emit(
                [render_inline(item, self._profile.inline_styles) for item in run]
            )

        if all(item.effective_shape is NodeShape.SCALAR_FIELD for item in run):
            # The label is identical for every entry, so state it once.
            lines = [f"**{label}:**"]
            lines.extend(f"- {item.value}{self._suffix(item)}" for item in run)
            return self._emit(["\n".join(lines)])

        return self._emit(self._as_block(self._field_lines(run, depth=0)))

    # --- tables -------------------------------------------------------------

    def _render_table(self, node: XmlNode) -> list[str]:
        return self._emit([f"**{node.display_name}**"]) + self._table_blocks(node)

    def _table_blocks(self, node: XmlNode) -> list[str]:
        table = detect_table(node)
        if table is None:
            return self._emit(self._as_block(self._field_lines(node.children, depth=0)))
        if table.rectangular:
            return self._emit(render_table(table, self._cell_text))
        return self._emit(
            render_ragged_table(table, self._cell_text, node.children[0].display_name)
        )

    def _nested_table_lines(self, node: XmlNode, *, depth: int) -> list[str]:
        table = detect_table(node)
        if table is None:
            return self._field_lines(node.children, depth=depth)
        pad = self._options.indent * depth
        lines: list[str] = []
        for index, cells in enumerate(table.rows, start=1):
            lines.append(f"{pad}- **{node.children[0].display_name} {index}**")
            for cell in cells:
                lines.append(
                    f"{pad}{self._options.indent}- **{cell.display_name}:** {self._cell_text(cell)}"
                )
        return lines

    def _cell_text(self, node: XmlNode) -> str:
        if node.shape is NodeShape.MIXED_BLOCK:
            return render_inline(node, self._profile.inline_styles)
        value = node.value
        attributes = self._attribute_text(node)
        if value and attributes:
            return f"{value} ({attributes})"
        return value or attributes

    # --- attributes ---------------------------------------------------------

    def _attribute_text(self, node: XmlNode) -> str:
        return ", ".join(f"{key}: {value}" for key, value in node.attributes.items())

    def _suffix(self, node: XmlNode) -> str:
        attributes = self._attribute_text(node)
        return f" — {attributes}" if attributes else ""

    def _attribute_lines(self, node: XmlNode) -> list[str]:
        if not node.attributes:
            return []
        return [
            "\n".join(f"- **{key}:** {value}" for key, value in node.attributes.items())
        ]

    # --- budget -------------------------------------------------------------

    def _emit(self, blocks: list[str]) -> list[str]:
        """Account emitted text against the output budget."""
        kept: list[str] = []
        for block in blocks:
            if self._budget <= 0:
                break
            self._budget -= len(block)
            kept.append(block)
        return kept
