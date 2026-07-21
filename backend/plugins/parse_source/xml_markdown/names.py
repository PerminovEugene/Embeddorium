"""Namespace-aware element and attribute naming.

``ElementTree`` reports namespaced names in Clark notation (``{uri}local``) and
discards the source prefix, so rendering needs its own naming decision. Local
names alone read best and are correct for the overwhelming majority of
documents, but they are ambiguous when two namespaces contribute the same local
name to one document — a mixed ``atom:title``/``dc:title`` feed would otherwise
render two unrelated fields under one label.

The resolver therefore qualifies names *only where a collision actually exists*,
and the prefix it uses comes from the document's own ``xmlns:`` declarations, so
the output is stable across runs and recognizable to anyone reading the source.
A default namespace has no declared prefix, so one is derived deterministically
from the namespace URI itself rather than invented (no ``ns0``-style counters,
which shift when unrelated parts of a document change).
"""

from __future__ import annotations

import re
from collections import defaultdict

XML_NS = "http://www.w3.org/XML/1998/namespace"
XML_SCHEMA_INSTANCE_NS = "http://www.w3.org/2001/XMLSchema-instance"

_NON_WORD = re.compile(r"[^0-9A-Za-z]+")


def split_qualified_tag(tag: str) -> tuple[str, str]:
    """Split a Clark-notation *tag* into ``(namespace, local_name)``."""
    if tag.startswith("{"):
        namespace, _, local = tag[1:].partition("}")
        return namespace, local
    return "", tag


def local_name(tag: str) -> str:
    """Return *tag* without its namespace."""
    return split_qualified_tag(tag)[1]


def resolve_display_prefixes(
    tags: list[str], declared: dict[str, str]
) -> dict[str, str]:
    """Return ``namespace -> display prefix`` for the namespaces needing one.

    *tags* is every element and attribute name in the document (Clark notation);
    *declared* maps namespace URI to the prefix the document declared for it.
    Namespaces whose local names are unique document-wide are absent from the
    result, meaning "render the local name bare".
    """
    namespaces_by_local: defaultdict[str, set[str]] = defaultdict(set)
    for tag in tags:
        namespace, local = split_qualified_tag(tag)
        if namespace:
            namespaces_by_local[local].add(namespace)

    colliding = {
        namespace
        for namespaces in namespaces_by_local.values()
        if len(namespaces) > 1
        for namespace in namespaces
    }
    return {
        namespace: declared.get(namespace) or _derive_prefix(namespace)
        for namespace in sorted(colliding)
    }


def _derive_prefix(namespace: str) -> str:
    """Derive a stable prefix from a namespace URI with no declared prefix."""
    parts = [part for part in _NON_WORD.split(namespace) if part]
    # The last meaningful segment identifies the vocabulary ("…/atom/1.0" ->
    # "atom"); trailing version-like segments are skipped so the prefix stays
    # readable.
    for part in reversed(parts):
        if not part.isdigit():
            return part.lower()
    return "ns"


def format_qualified_name(tag: str, prefixes: dict[str, str]) -> str:
    """Render *tag* for display, qualifying it only when *prefixes* demands it."""
    namespace, local = split_qualified_tag(tag)
    if namespace == XML_NS:
        return f"xml:{local}"
    prefix = prefixes.get(namespace)
    return f"{prefix}:{local}" if prefix else local
