-- Make a templated search execution attributable to the values that produced it.
--
-- Until now, template expansion happened entirely in the browser: the UI
-- substituted a variable group's values into the query text and POSTed the
-- finished strings. The server therefore never learned that a template existed.
-- Two consequences, both fixed here:
--
--   * An execution recorded only its rendered text. "Every execution of
--     template X", and "template X under group A vs group B", were not
--     answerable — the link to the group was never stored.
--   * A templated query could not be saved as a Search Query at all, because
--     the only thing the server saw was one of its renderings.
--
-- With rendering moved server-side, an execution now records all three parts of
-- what ran: the template (query_id), the values (variable_group_id) and the
-- resulting text (rendered_text).
--
-- Idempotency (run_migrations() re-executes every *.sql file on every run):
-- every step is guarded by a catalog check or IF NOT EXISTS, so a second run is
-- a no-op.

-- 1. query_text -> rendered_text.
--
--    The column always held the *rendered* string, not the query's text: with a
--    template it was never equal to search_queries.text. The old name invited
--    reading it as a copy of the query, which is exactly the confusion this
--    refactor removes. Renaming preserves every row.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'searches' AND column_name = 'query_text'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'searches' AND column_name = 'rendered_text'
    )
    THEN
        ALTER TABLE searches RENAME COLUMN query_text TO rendered_text;
    END IF;
END $$;

-- Fresh databases that never had query_text still need the column. (Migration
-- 036 creates it under the old name; on a fresh run the rename above has
-- already moved it, and this is the belt-and-braces path.)
ALTER TABLE searches
    ADD COLUMN IF NOT EXISTS rendered_text TEXT NOT NULL DEFAULT '';

-- 1b. Sweep up the empty shell that migration 036 re-creates on every run.
--
--     The runner re-executes *every* migration file on every run, so once the
--     rename above has moved the column away, 036's
--     `ADD COLUMN IF NOT EXISTS query_text` finds nothing and helpfully creates
--     a fresh empty one. Without this sweep the table would carry a permanent
--     vestigial query_text alongside rendered_text — the same trap 036 itself
--     documents for the leftover search_inputs table, and a standing invitation
--     to write to the wrong column.
--
--     Guarded on emptiness: if the column somehow holds real text (a partial or
--     interrupted upgrade where the rename did not run), it is left alone
--     rather than silently discarding a history snapshot. The rename in step 1
--     is what moves real data; this only ever removes an empty artefact.
--     The row check goes through EXECUTE because plpgsql plans a statement's
--     whole condition when it reaches it, so a literal reference to query_text
--     would fail to plan on databases where the column is already gone.
DO $$
DECLARE
    populated_rows BIGINT;
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'searches' AND column_name = 'query_text'
    ) AND EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'searches' AND column_name = 'rendered_text'
    )
    THEN
        EXECUTE 'SELECT count(*) FROM searches WHERE coalesce(query_text, '''') <> '''''
            INTO populated_rows;
        IF populated_rows = 0 THEN
            ALTER TABLE searches DROP COLUMN query_text;
        END IF;
    END IF;
END $$;

-- 2. The variable group whose values were substituted in.
--
--    Nullable by design, and NULL means two legitimate things: the query had no
--    placeholders, or the user filled them from an ad-hoc group they never
--    saved. rendered_text carries the truth of what ran in both cases, so a
--    NULL here is never a loss of history. Every pre-existing row is NULL:
--    those executions arrived pre-rendered and their group is genuinely
--    unknowable — inventing a link would be worse than admitting that.
ALTER TABLE searches
    ADD COLUMN IF NOT EXISTS variable_group_id UUID;

-- ON DELETE SET NULL, matching searches_query_id_fkey: deleting a reusable
-- variable group must not delete the history of executions that used it.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'searches_variable_group_id_fkey'
    ) THEN
        ALTER TABLE searches
            ADD CONSTRAINT searches_variable_group_id_fkey
            FOREIGN KEY (variable_group_id) REFERENCES variable_groups (id)
            ON DELETE SET NULL;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS searches_variable_group_id_idx
    ON searches (variable_group_id);

-- 3. Drop the redundant flat mirrors from the stored configuration.
--
--    _persist_search used to dump the nested config and then inject
--    search_method/top_n beside it, so one JSONB document carried both
--    camelCase stage keys and snake_case duplicates of two of their values —
--    which could disagree with the stages they duplicated. Those two values are
--    now derived from the stages (SearchPipelineConfig.search_method/top_k), so
--    the copies are dead weight.
--
--    Only touched where the nested shape is present: for a genuinely legacy
--    flat row these keys are the entire configuration, and the read path
--    migrates that shape rather than discarding it.
UPDATE searches
SET search_config = search_config - 'top_n' - 'search_method'
WHERE search_config ? 'retrieval'
  AND (search_config ? 'top_n' OR search_config ? 'search_method');
