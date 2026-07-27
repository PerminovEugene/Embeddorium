# XML rendering profiles

The XML → markdown renderer in this package is **domain-agnostic**. It renders
any well-formed XML document with no profile at all, using only generic
structural heuristics (`GENERIC_PROFILE`). Nothing in the core knows about any
particular document schema or vocabulary.

A **profile** is an *optional, custom* plugin that improves output for one
specific schema whose conventions the generic algorithm cannot infer. A profile
may override a bounded set of decisions:

- title extraction,
- section labelling,
- inline element mappings,
- extra ignored attributes,
- table / list recognition.

Profiles are selected by the document's **root namespace URI** and are
auto-discovered: every profile module is imported once at startup and registers
itself via `register_profile(namespace, RenderProfile(...))`.

## Custom profiles — not part of the core

The core (`__init__.py`, `GENERIC_PROFILE`) ships **no** schema-specific
profiles. Concrete profiles are *custom* plugins and live in
[`custom/`](custom/) — the dedicated custom folder for the parse-source actor's
XML renderer:

| Custom profile | Schema | Namespace |
| --- | --- | --- |
| [`custom/juurakt.py`](custom/juurakt.py) | Estonian legal acts (`Juurakt`) | `Juurakt` |

These exist purely as references. **Embeddorium is not a legal tool** — the
Juurakt profile is one worked example of tailoring output to a domain-specific
schema. Deleting it changes nothing for any other document; Juurakt files simply
fall back to the generic renderer.

## Writing your own profile

1. Copy `custom/juurakt.py` to a new module under `custom/`.
2. Set the namespace your documents use as their root element's XML namespace.
3. Implement only the overrides you need (e.g. `find_title`, `section_label`,
   `classify`) — leave the rest to the generic algorithm.
4. Call `register_profile(<namespace>, RenderProfile(name=..., ...))` at import
   time. Discovery picks it up automatically; no wiring elsewhere is required.

See [`docs/plugins.md`](../../../../../../docs/plugins.md#example-processing-estonian-legal-acts-juurakt)
for the end-to-end Estonian-act example (custom profile + custom chunker).
