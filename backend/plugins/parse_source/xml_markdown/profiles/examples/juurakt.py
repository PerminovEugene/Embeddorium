"""EXAMPLE custom profile — Estonian legal-act (``Juurakt``) schema.

This module is **not** part of Embeddorium's domain-agnostic core. It is a
bundled, illustrative example of a schema-specific rendering profile, shipped so
authors have a concrete reference to copy for their own document schemas. Delete
it and nothing else changes — Juurakt documents simply fall back to the generic
renderer (losing only the ``# <title>`` heading, which becomes an ordinary
field). See ``../README.md`` for how to write your own profile.

Every Juurakt-specific rule lives in this one module; the generic renderer knows
nothing about the vocabulary below. The one thing the generic algorithm cannot
infer here is the title: the act's name sits at ``aktinimi/nimi/pealkiri``, and
no generic, conservative strategy should promote an arbitrarily-named nested
scalar to the document title.
"""

from __future__ import annotations

from backend.plugins.parse_source.xml_markdown.model import NodeShape, XmlNode
from backend.plugins.parse_source.xml_markdown.profiles import (
    RenderProfile,
    register_profile,
)

JUURAKT_NAMESPACE = "Juurakt"

_TITLE_TAG = "pealkiri"


def find_act_title(root: XmlNode) -> XmlNode | None:
    """Return the node holding the act's title, if the document has one.

    The first ``pealkiri`` in document order is the act name; later ones label
    chapters and sections, which is why the search stops at the first hit.
    """
    return _first_by_tag(root, _TITLE_TAG)


def _first_by_tag(node: XmlNode, tag: str) -> XmlNode | None:
    for child in node.children:
        if child.tag == tag and child.shape is NodeShape.SCALAR_FIELD:
            return child
        found = _first_by_tag(child, tag)
        if found is not None:
            return found
    return None


register_profile(
    JUURAKT_NAMESPACE,
    RenderProfile(name="juurakt", find_title=find_act_title),
)
