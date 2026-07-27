---
name: custom-plugin
description: Checklist for adding a custom (domain- or schema-specific) plugin — chunker, XML render profile, format parser, filter, fetcher, validator, or provider. Use when tailoring Embeddorium to a specific document type without touching the generic core.
---

# Add a custom plugin

Embeddorium's core is domain-agnostic. Anything specific to one schema, format, or domain is a
plugin, and it belongs in the **`custom/` folder of its actor's plugin package** — never in a
generic module. Discovery walks subpackages, so a `custom/` module needs no registration.

## Where it goes

| You are customizing… | Put the module in | Base / mechanism |
| --- | --- | --- |
| How a document is split | `backend/plugins/chunkers/custom/` | subclass `Chunker` |
| How one XML **schema** renders | `backend/plugins/parse_source/xml_markdown/profiles/custom/` | `register_profile(namespace, RenderProfile(...))` |
| A new **file format** parser | `backend/plugins/parse_source/formats/custom/` | subclass `FormatParser` |
| Relevance filtering | `backend/plugins/filter_documents/custom/` | filter strategy base |
| Source validate / fetch | `backend/plugins/{validate,fetch}_source/custom/` | strategy base |
| A model provider | `backend/plugins/provider_types/<name>/` | `ProviderTypeAdapter` + `ModelTypeHandler` |

If the actor's package has no `custom/` folder yet, create it with an `__init__.py` whose
docstring states these are custom, domain-specific plugins, not core.

## Rules (apply to every plugin kind)

1. **No domain vocabulary in generic modules.** Keep the schema/domain knowledge inside the one
   `custom/` module. For XML, prefer a *render profile* over a bespoke parser so all vocabulary
   lives in the profile and downstream chunkers consume plain markdown by *shape*.
2. **Declare a named `config`** (`ChunkerConfig`, `FormatParserConfig`, `RenderProfile`, …) with
   a stable snake_case `name`. `FieldSpec` keys are snake_case and read via `self._get`.
3. **Stay a pure strategy.** No DB, files, outbox, links, or status changes — the actor owns
   those. Return `[]` for empty input; never raise on malformed/empty content.
4. **Custom chunk metadata** cannot use the reserved keys `chunk_id`, `document_id`,
   `dataset_id`, `pipeline_run_id`, `embedding_model`.
5. **Fall back gracefully.** A structure-aware plugin must degrade to sane generic behavior when
   the expected structure is absent (e.g. return the whole text as one chunk).

## Prove it works

- Add a focused test under `backend/tests/plugins/<actor>/` — instantiate the class and call it
  directly; most plugins need no DB or broker. Include an end-to-end pass over a real fixture.
- `.venv/bin/python -m pytest backend/tests/plugins/<actor> -q` (use the `.venv` python).
- If it's a chunker/parser/provider surfaced by the API, restart `server` + the relevant worker
  and confirm it appears: `curl -sS http://localhost:8000/chunkers` (or `/actor-configs`,
  `/providers/configs`).

## Reference example

The Estonian legal-act (`Juurakt`) chain is the canonical worked example: a custom render
profile (`.../profiles/custom/juurakt.py`) + a custom chunker
(`chunkers/custom/juurakt_act.py`). See `docs/plugins.md` →
"Example: processing Estonian legal acts (Juurakt)". Copy both modules, change the namespace and
heading shape, and you have a new domain chain with zero core edits.
