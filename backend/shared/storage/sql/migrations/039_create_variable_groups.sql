-- Reusable, named sets of template-variable values.
--
-- Search/Compare queries can be templated with positional placeholders
-- ({{0}}, {{1}}, …). A variable group binds concrete values to those positions
-- ("good", "bad") under a name ("book reviews") so the same substitutions can
-- be reused across searches without retyping.
--
-- `values` is a JSONB array of strings, positional: values[0] fills {{0}}.
--
-- Idempotent: the migration runner re-executes every *.sql file on every run,
-- so every statement is guarded with IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS variable_groups (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name       TEXT NOT NULL,
    values     JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS variable_groups_created_idx
    ON variable_groups (created_at DESC);
