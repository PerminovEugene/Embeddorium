-- Promote the implicit "search input" into a first-class, reusable Search Query.
--
-- Before this migration every /search launch created a *new* search_inputs row,
-- so the table was an append-only log of query text, not a reusable entity. The
-- Search Query domain needs the opposite: one row per information need, reused
-- across interactive search, search history, Search Comparison and Evaluation
-- Sets.
--
-- Rather than introducing a second competing query table (which would leave two
-- permanent entities with overlapping purposes), the existing table is renamed
-- in place. Renaming preserves every existing row and every existing FK value,
-- so no saved search loses its query text.
--
-- Existing rows are marked is_saved = false: they were created implicitly by a
-- search launch, never deliberately saved by a user. They stay fully readable in
-- history but do not clutter the "my saved queries" picker. Nothing is discarded.
--
-- searches.user_input_id -> searches.query_id, and the FK is relaxed from
-- ON DELETE CASCADE to ON DELETE SET NULL. Deleting a query must not delete the
-- history of executions that used it; the execution keeps its own immutable
-- query_text snapshot (added below) so it stays inspectable forever.
--
-- Idempotency (required: run_migrations() re-executes every *.sql file in
-- migrations/ inside one transaction on every boot): every step is wrapped in a
-- catalog existence check, so a second run is a no-op.

-- 1. Rename search_inputs -> search_queries (only if not already done).
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE tablename = 'search_inputs')
       AND NOT EXISTS (SELECT 1 FROM pg_tables WHERE tablename = 'search_queries')
    THEN
        ALTER TABLE search_inputs RENAME TO search_queries;
    END IF;
END $$;

-- Fresh databases that never had search_inputs still need the table.
CREATE TABLE IF NOT EXISTS search_queries (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    text       TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 1b. Sweep up the empty shell that migration 026 re-creates on every boot.
--
--     This runner re-executes *every* migration file on every start, so once
--     the rename above has moved the original table away, 026's
--     `CREATE TABLE IF NOT EXISTS search_inputs` finds nothing and helpfully
--     creates a fresh empty one. Without this sweep the database would carry a
--     permanent vestigial `search_inputs` table alongside `search_queries` —
--     exactly the "two permanent query entities" this migration exists to
--     avoid, and a trap for the next person reading the schema.
--
--     Guarded on emptiness: if the table somehow holds rows (a partial or
--     interrupted upgrade), it is left alone rather than silently discarding
--     query text. The rename in step 1 is what moves real data; this only ever
--     removes an empty artefact.
--     The row check goes through EXECUTE rather than a plain sub-select:
--     plpgsql plans a statement's whole condition when it reaches it, so a
--     literal `SELECT 1 FROM search_inputs` would fail to plan — and abort the
--     migration — on exactly the databases where step 1 already renamed the
--     table away. Dynamic SQL defers that planning until the guard has proven
--     the table exists.
DO $$
DECLARE
    leftover_rows BIGINT;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_tables WHERE tablename = 'search_inputs')
       AND EXISTS (SELECT 1 FROM pg_tables WHERE tablename = 'search_queries')
    THEN
        EXECUTE 'SELECT count(*) FROM search_inputs' INTO leftover_rows;
        IF leftover_rows = 0 THEN
            DROP TABLE search_inputs;
        END IF;
    END IF;
END $$;

-- 2. First-class query fields.
--    label    - optional human name ("pricing questions"), independent of text.
--    is_saved - true for deliberately created/reusable queries; false for the
--               ad-hoc text of a one-off search launch.
ALTER TABLE search_queries
    ADD COLUMN IF NOT EXISTS label      TEXT,
    ADD COLUMN IF NOT EXISTS is_saved   BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS search_queries_is_saved_created_idx
    ON search_queries (is_saved, created_at DESC);

-- 3. searches.user_input_id -> searches.query_id.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'searches' AND column_name = 'user_input_id'
    ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'searches' AND column_name = 'query_id'
    )
    THEN
        ALTER TABLE searches RENAME COLUMN user_input_id TO query_id;
    END IF;
END $$;

-- 4. Immutable execution snapshot of the query text.
--
--    This is what decouples historical executions from the mutable query: once
--    a search has run, editing (or deleting) its Search Query must never rewrite
--    what that execution actually asked. The snapshot is written at execution
--    time and never updated.
ALTER TABLE searches
    ADD COLUMN IF NOT EXISTS query_text TEXT NOT NULL DEFAULT '';

-- Backfill the snapshot for pre-existing searches from their query row. Only
-- rows still holding the placeholder are touched, so re-running is a no-op.
UPDATE searches s
SET query_text = q.text
FROM search_queries q
WHERE s.query_id = q.id
  AND s.query_text = '';

-- 5. Relax the FK: dropping a query must not cascade-delete its history.
DO $$
DECLARE
    fk_name TEXT;
BEGIN
    SELECT con.conname INTO fk_name
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    WHERE rel.relname = 'searches'
      AND con.contype = 'f'
      AND con.confrelid = 'search_queries'::regclass;

    IF fk_name IS NOT NULL THEN
        EXECUTE format('ALTER TABLE searches DROP CONSTRAINT %I', fk_name);
    END IF;
END $$;

-- query_id becomes nullable so ON DELETE SET NULL is legal; the query_text
-- snapshot carries the meaning once the query row is gone.
ALTER TABLE searches ALTER COLUMN query_id DROP NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'searches_query_id_fkey'
    ) THEN
        ALTER TABLE searches
            ADD CONSTRAINT searches_query_id_fkey
            FOREIGN KEY (query_id) REFERENCES search_queries (id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS searches_query_id_idx ON searches (query_id);
