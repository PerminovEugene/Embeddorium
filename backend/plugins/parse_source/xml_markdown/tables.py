"""Structural table detection and markdown table rendering.

Detection is deliberately name-blind: ``<table><tr><td>`` and
``<priceGrid><entry><value>`` are the same shape, and only shape is tested —
repeated row-like children, each holding cell-like children, forming a roughly
rectangular matrix. Conventional names are not consulted at all here, so a
schema that invents its own vocabulary still gets a table.

Two matrix flavours qualify:

* **positional** — every cell shares one tag (``<cell>``/``<td>``), so column
  identity comes from position and the first row serves as the header;
* **keyed** — every row repeats the same sequence of *distinct* field names, so
  the field names are the header. This needs more rows and short values before
  it outranks rendering the same data as repeated records, because two records
  with two fields each read better as records than as a 2×2 grid.

Ragged or block-bearing matrices fall back to a nested-list form that still
pairs every cell with its row and label.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from backend.plugins.parse_source.xml_markdown.model import NodeShape, XmlNode

CellRenderer = Callable[[XmlNode], str]

# A keyed matrix has to be clearly tabular before it beats repeated records.
# Two columns of key/value pairs are a record list — `<num>`/`<text>` clauses
# read as numbered items, not as a grid — so a real keyed table needs three.
MIN_KEYED_ROWS = 3
MIN_KEYED_COLUMNS = 3
MAX_KEYED_CELL_LENGTH = 60

_CELL_SHAPES = (
    NodeShape.SCALAR_FIELD,
    NodeShape.EMPTY,
    NodeShape.MIXED_BLOCK,
    NodeShape.ATTRIBUTE_ONLY,
)


@dataclass(frozen=True)
class TableShape:
    """A detected matrix: its rows, and how it should be headed."""

    rows: list[list[XmlNode]]
    header: list[str]
    """Column labels; empty when the first row supplies them."""

    rectangular: bool

    @property
    def first_row_is_header(self) -> bool:
        return not self.header


def detect_table(node: XmlNode) -> TableShape | None:
    """Return the matrix *node* forms, or ``None`` when it is not table-shaped."""
    rows = node.children
    if len(rows) < 2 or node.has_direct_text:
        return None
    if len({(row.namespace, row.tag) for row in rows}) != 1:
        return None

    matrix: list[list[XmlNode]] = []
    for row in rows:
        if row.has_direct_text or row.attributes:
            return None
        cells = row.children
        if not cells or any(cell.effective_shape not in _CELL_SHAPES for cell in cells):
            return None
        matrix.append(cells)

    if max(len(cells) for cells in matrix) < 2:
        return None

    rectangular = len({len(cells) for cells in matrix}) == 1
    cell_tags = {cell.tag for cells in matrix for cell in cells}

    if len(cell_tags) == 1:
        return TableShape(rows=matrix, header=[], rectangular=rectangular)

    keyed_header = _keyed_header(matrix)
    if (
        keyed_header
        and rectangular
        and len(matrix) >= MIN_KEYED_ROWS
        and len(keyed_header) >= MIN_KEYED_COLUMNS
    ):
        return TableShape(rows=matrix, header=keyed_header, rectangular=True)
    return None


def _keyed_header(matrix: list[list[XmlNode]]) -> list[str]:
    """Return the shared field-name sequence, or ``[]`` if rows disagree."""
    sequences = {tuple(cell.display_name for cell in cells) for cells in matrix}
    if len(sequences) != 1:
        return []
    header = list(next(iter(sequences)))
    if len(set(header)) != len(header):
        return []
    too_long = any(
        len(cell.value) > MAX_KEYED_CELL_LENGTH for cells in matrix for cell in cells
    )
    return [] if too_long else header


def escape_cell(text: str) -> str:
    """Make *text* safe inside a markdown table cell."""
    collapsed = " ".join(text.split()) if "\n" in text else text
    return collapsed.replace("\\", "\\\\").replace("|", "\\|").strip()


def render_table(table: TableShape, render_cell: CellRenderer) -> list[str]:
    """Render *table* as markdown, using *render_cell* to stringify each cell.

    The cell renderer is injected so this module stays free of render-stage
    concerns (inline styles, attribute display).
    """
    if table.first_row_is_header:
        header = [escape_cell(render_cell(cell)) for cell in table.rows[0]]
        body = table.rows[1:]
    else:
        header = [escape_cell(name) for name in table.header]
        body = table.rows

    width = len(header)
    lines = [
        f"| {' | '.join(header)} |",
        f"|{'|'.join(' --- ' for _ in header)}|",
    ]
    for cells in body:
        values = [escape_cell(render_cell(cell)) for cell in cells]
        values += [""] * (width - len(values))
        lines.append(f"| {' | '.join(values[:width])} |")
    return ["\n".join(lines)]


def render_ragged_table(
    table: TableShape, render_cell: CellRenderer, label: str
) -> list[str]:
    """Render a non-rectangular matrix while keeping row and cell boundaries."""
    lines: list[str] = []
    for index, cells in enumerate(table.rows, start=1):
        lines.append(f"- **{label} {index}**")
        for cell in cells:
            value = render_cell(cell)
            lines.append(
                f"  - **{cell.display_name}:** {value}"
                if value
                else f"  - **{cell.display_name}**"
            )
    return ["\n".join(lines)]
