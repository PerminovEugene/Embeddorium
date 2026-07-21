"""Attribute retention policy.

Attributes are where a large share of real XML data lives — units, codes,
language tags, links, references — so discarding them wholesale loses content.
Retaining all of them instead floods embedding text with transport noise:
schema locations and UUID-shaped record identifiers that no reader or retriever
benefits from.

The default (:data:`AttributePolicy.SEMANTIC`) keeps anything that looks like
user data and drops two well-defined classes of machine plumbing, identified by
*standard XML* names and by *value shape* rather than by any schema's
vocabulary:

* XML Schema instance bookkeeping (``xsi:schemaLocation`` and friends);
* identifiers — the standard ``id``/``xml:id`` names, plus any attribute whose
  value is UUID-shaped regardless of what it is called.

:data:`AttributePolicy.ALL` keeps everything (deterministic document order);
:data:`AttributePolicy.NONE` keeps nothing.
"""

from __future__ import annotations

import re
from enum import StrEnum

from backend.plugins.parse_source.xml_markdown.names import (
    XML_NS,
    XML_SCHEMA_INSTANCE_NS,
    format_qualified_name,
    split_qualified_tag,
)


class AttributePolicy(StrEnum):
    """How much attribute detail reaches the rendered markdown."""

    SEMANTIC = "semantic"
    ALL = "all"
    NONE = "none"


_UUID_VALUE = re.compile(
    r"^\{?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\}?$",
    re.IGNORECASE,
)

# Standard XML/XSD identifier and bookkeeping names. These are W3C vocabulary,
# not any document schema's, so keying on them keeps the policy generic.
_IDENTIFIER_NAMES = frozenset({"id"})
_SCHEMA_INSTANCE_NOISE = frozenset({"schemaLocation", "noNamespaceSchemaLocation"})


def is_noise_attribute(qualified_name: str, value: str) -> bool:
    """Return whether *qualified_name*/*value* is machine plumbing, not content."""
    namespace, local = split_qualified_tag(qualified_name)

    if namespace == XML_SCHEMA_INSTANCE_NS and local in _SCHEMA_INSTANCE_NOISE:
        return True
    # `xml:space` directs whitespace handling, which the renderer already
    # honours; echoing it into the text would be noise. `xml:lang` is data and
    # is deliberately not listed here.
    if namespace == XML_NS and local == "space":
        return True
    if local in _IDENTIFIER_NAMES:
        return True
    return bool(_UUID_VALUE.match(value.strip()))


def select_attributes(
    raw: dict[str, str],
    *,
    policy: AttributePolicy,
    prefixes: dict[str, str],
    ignored: frozenset[str] = frozenset(),
) -> dict[str, str]:
    """Return the attributes to render, keyed by display name.

    *ignored* holds profile-supplied local names to drop on top of the policy.
    Document order is preserved so output stays deterministic.
    """
    if policy is AttributePolicy.NONE:
        return {}

    selected: dict[str, str] = {}
    for qualified_name, value in raw.items():
        _, local = split_qualified_tag(qualified_name)
        if local in ignored:
            continue
        if policy is AttributePolicy.SEMANTIC and is_noise_attribute(
            qualified_name, value
        ):
            continue
        selected[format_qualified_name(qualified_name, prefixes)] = value.strip()
    return selected
