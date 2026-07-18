# Create a plugin

Embeddorium discovers plugins by importing modules under `backend/plugins` and
collecting concrete strategy subclasses that declare a named config. There is no
central registry to edit and no marketplace: you add a module, restart the
processes that consume it, and it appears in the API metadata.

This page covers the shared workflow. For the specific contracts, see
[Plugin API](../../reference/plugin-api.md). For concept-level motivation, see
[Plugins](../../concepts/plugins.md).

## The workflow

1. **Add a module** under the right package (`backend/plugins/chunkers`,
   `backend/plugins/provider_types/<name>`, and so on) with a class that sets a
   named config and the required interface.
2. **Restart discovery consumers.** Registries cache discovery for the life of
   each process, so restart the `server` and the relevant worker (for example
   `worker-chunk-document` for a chunker).
3. **Verify metadata.** Confirm the plugin appears in the API:

   ```sh
   curl -sS http://localhost:8000/chunkers
   curl -sS http://localhost:8000/actor-configs
   curl -sS http://localhost:8000/providers/configs
   ```

4. **Add a focused test.** Most strategies are pure enough to unit-test without
   RabbitMQ or PostgreSQL.

## Rules that apply to every plugin

- A module that fails to import is logged and skipped; it does not break other
  plugins. Keep heavy or optional imports inside methods, not at module top
  level.
- Duplicate strategy names keep the first class discovered and log a warning.
- Field keys in `FieldSpec` are stored verbatim in the run snapshot; use
  snake_case.
- Strategies should not persist data, publish messages, or change status — the
  actor owns those.

## What you can extend today

- [Add an embedding provider](add-an-embedding-provider.md)
- [Add a parser or chunker](add-a-parser-or-chunker.md)

The frontend exposes a selectable strategy for chunkers. Other actors choose a
built-in strategy by dataset type or a fixed mapping, so a new strategy for those
actors is discovered by the backend but needs a frontend change to be selectable.
