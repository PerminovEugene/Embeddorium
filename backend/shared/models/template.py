"""Positional template placeholders for Search/Compare queries.

A query's text may be a **template** carrying positional placeholders —
``{{0}}``, ``{{1}}``, … — that a :class:`~backend.shared.models.variable_group.
VariableGroup` fills in. One template plus N groups is how a user asks the same
question across a set of substitutions:

    template "1 {{0}} {{1}}" + group ["a", "b"]  ->  "1 a b"
    template "2 {{1}} {{0}}" + group ["a", "b"]  ->  "2 b a"

Rendering lives here (server-side) rather than in the browser so that what gets
executed is derived from stored data: the execution row can reference both the
template and the group that produced its text, instead of recording an opaque
pre-rendered string whose origin is lost.

Placeholders are **positional and validated**. An index with no corresponding
value is an error, not a silently un-substituted ``{{2}}`` left in the query —
a query that quietly searches for its own placeholder text returns confidently
wrong results, which is worse than refusing to run.
"""

from __future__ import annotations

import re
from typing import Sequence

# ``{{0}}``, with tolerance for inner whitespace (``{{ 0 }}``). Only digits are
# recognised: placeholders are positional, so a non-numeric ``{{foo}}`` is not a
# placeholder at all and is left untouched as literal text.
#
# The digit class is ASCII ``[0-9]``, deliberately not ``\d``. Python's ``\d``
# also matches Unicode decimal digits (fullwidth ``０``, Arabic-Indic ``٠``, …)
# while JavaScript's does not, so ``\d`` here would make the browser's preview
# disagree with what the server actually runs — the preview would show a
# placeholder left literal that the server then substituted. Pinning both sides
# to ASCII keeps the preview honest.
PLACEHOLDER_PATTERN = re.compile(r"\{\{\s*([0-9]+)\s*\}\}")


class TemplateError(ValueError):
    """A template could not be rendered with the given values."""


def placeholder_indices(text: str) -> list[int]:
    """Every distinct placeholder index in *text*, ascending.

    ``"2 {{1}} {{0}} {{1}}"`` -> ``[0, 1]``.
    """
    if not text:
        return []
    return sorted({int(match) for match in PLACEHOLDER_PATTERN.findall(text)})


def is_template(text: str) -> bool:
    """Whether *text* carries at least one positional placeholder."""
    return bool(placeholder_indices(text))


def template_arity(text: str) -> int:
    """How many values a group must supply to render *text*.

    This is ``max(index) + 1``, not the count of distinct placeholders: a
    template using only ``{{3}}`` still needs a group four values deep, because
    the values are addressed by position.
    """
    indices = placeholder_indices(text)
    return indices[-1] + 1 if indices else 0


def render_template(text: str, values: Sequence[str]) -> str:
    """Substitute positional *values* into *text*.

    Raises :class:`TemplateError` when the template references a position the
    group does not supply, naming both the placeholder and the shortfall so the
    user can fix either side.
    """
    if not text:
        return text

    required = template_arity(text)
    if required > len(values):
        missing = sorted(i for i in placeholder_indices(text) if i >= len(values))
        raise TemplateError(
            f"Template needs {required} value(s) but the variable group supplies "
            f"{len(values)}; no value for "
            + ", ".join(f"{{{{{i}}}}}" for i in missing)
        )

    return PLACEHOLDER_PATTERN.sub(lambda m: values[int(m.group(1))], text)
