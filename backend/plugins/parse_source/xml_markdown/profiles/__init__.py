"""Optional, schema-specific rendering profiles (domain-agnostic core).

The generic renderer is complete on its own — every document renders correctly
with :data:`GENERIC_PROFILE`, and Embeddorium ships no domain assumptions. A
profile exists only to improve output for a schema whose conventions the generic
algorithm cannot infer, and it can override a bounded set of decisions: title
extraction, section labelling, inline element mappings, extra ignored
attributes, and table/list recognition.

This module and :data:`GENERIC_PROFILE` are domain-agnostic and reference no
particular vocabulary. Concrete, schema-specific profiles are *custom examples*
that live under :mod:`.examples` (e.g. the Estonian ``Juurakt`` legal-act
profile) — see ``README.md``.

Profiles are selected by the document's **root namespace URI**, and are
discovered the way the rest of the repo's plugins are: every profile module
(including those under :mod:`.examples`) is imported once and registers itself,
keeping each schema's knowledge entirely inside its own module.
"""

from __future__ import annotations

import importlib
import pkgutil
from collections.abc import Callable
from dataclasses import dataclass, field

from backend.plugins.parse_source.xml_markdown.inline import (
    DEFAULT_INLINE_STYLES,
    InlineStyle,
)
from backend.plugins.parse_source.xml_markdown.model import NodeShape, XmlNode


@dataclass(frozen=True)
class RenderProfile:
    """Schema-specific overrides layered onto the generic renderer."""

    name: str

    inline_styles: dict[str, InlineStyle] = field(
        default_factory=lambda: dict(DEFAULT_INLINE_STYLES)
    )

    ignored_attributes: frozenset[str] = frozenset()
    """Extra attribute local names to drop, on top of the attribute policy."""

    find_title: Callable[[XmlNode], XmlNode | None] | None = None
    """Locate the node holding the document title. It is marked consumed, so a
    title never appears both as the heading and again in the body."""

    section_label: Callable[[XmlNode], str | None] | None = None
    """Override the heading text for a node. ``None`` defers to the generic
    ``display_name — caption`` form."""

    classify: Callable[[XmlNode], NodeShape | None] | None = None
    """Override structural classification, including table and list
    recognition. ``None`` defers to the generic algorithm."""


GENERIC_PROFILE = RenderProfile(name="generic")

_BY_NAMESPACE: dict[str, RenderProfile] = {}
_discovered = False


def register_profile(namespace: str, profile: RenderProfile) -> None:
    """Bind *profile* to documents whose root element is in *namespace*."""
    _BY_NAMESPACE[namespace] = profile


def profile_for(namespace: str) -> RenderProfile:
    """Return the profile registered for *namespace*, else the generic one."""
    _discover()
    return _BY_NAMESPACE.get(namespace, GENERIC_PROFILE)


def _discover() -> None:
    """Import every profile module once so registration side effects run.

    Walks submodules recursively so bundled example profiles under
    :mod:`.examples` register themselves exactly like a top-level profile would.
    """
    global _discovered
    if _discovered:
        return
    # Set first: a profile module importing this package must not re-enter.
    _discovered = True
    for module in pkgutil.walk_packages(__path__, prefix=f"{__name__}."):
        importlib.import_module(module.name)
