---
name: technical-writer
description: Conventions for writing the user-facing documentation under docs/. Use when adding or editing a page in docs/, the README, or CONTRIBUTING — guides, reference tables, screenshots, and cross-links.
---

# Technical writer

Plain markdown rendered on GitHub — there is no docs site generator, so no admonitions, no
front matter, no shortcodes. Match the voice of `docs/datasets.md` and `docs/providers.md`.

## Structure

- One page per topic, flat in `docs/`: `getting-started`, `architecture`, `providers`,
  `datasets`, `ingestion`, `retrieval`, `plugins`, `mcp-server`, `reference`. New page? Add a
  row to the Documentation table in `docs/index.md` — that table is the only navigation.
- The subdirectories (`docs/concepts/`, `architecture/`, `guides/`, `product/`,
  `development/`, `reference/`) are consolidated-away stubs: a heading plus
  `Moved to [x.md](../x.md).` Never write content there; when a page merges into a top-level
  one, leave a stub behind so old links resolve.
- Open with a one-paragraph answer to "what is this and why does it exist", then the
  mechanism, then tasks, then troubleshooting. Sentence-case headings, `##`/`###` only.

## Writing

- Wrap prose at ~90 columns. Tables, code, and links may overrun.
- State what the code does today. Facts get verified against `backend/` or `ui/` before they
  ship — no aspirational or future-tense claims, and known gaps go in a limitations list.
- Bold a **term** at its first definition, then use it consistently. Present tense, active
  voice, second person for instructions.
- Tables for anything enumerable — env vars, entities, capabilities, use cases. Prose for the
  one idea a page is built around.
- ` ```text ` fenced ASCII for flow and data-model diagrams; ` ```sh ` for `curl -sS`
  examples against `http://localhost:8000`. Show real payloads, not placeholders.
- Cross-link with relative paths and deep anchors (`ingestion.md#pipelines`,
  `index.md#the-core-idea-corpus-and-index-are-separate`) instead of restating another page.
- No emoji, no marketing adjectives, no "simply"/"just"/"easily".

## Screenshots

Live in `docs/assets/screenshots/`, referenced as raw HTML so they render at full width:

```html
<img src="assets/screenshots/create_dataset.png" alt="The Datasets page: the Configuration tab of a new web dataset, with Name, Source type and URL">
```

Alt text names the page and what is visible on it. Reuse an existing shot before capturing a
new one; if the UI changed, replace the file and keep the name.

## Checks before done

- Every relative link and `#anchor` resolves, including from `README.md` and `docs/index.md`.
- Env vars, endpoints, config keys, and plugin names are copied from the source, not recalled.
- New page is listed in `docs/index.md`; a moved page left a stub.
