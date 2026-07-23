-- Persist the per-stage intermediate rankings of a search execution.
--
-- The redesigned search pipeline runs as explicit sequential stages
-- (retrieval -> fusion -> reranking -> output). To let the Search Lab compare
-- how fusion and reranking reshape results, each execution now records a
-- snapshot of every stage's ranking (per-retriever candidates, the fused pool,
-- the reranked pool and the final results) plus per-stage timing/metadata.
--
-- ``searches.results`` keeps holding the *final* result hits (unchanged, so
-- existing history/comparison keep working); ``stages`` is purely additive.
-- Legacy rows created before this column simply carry the default '{}' and the
-- comparison UI falls back to ``results`` (final stage only) for them.
--
-- Idempotency (run_migrations() re-executes every *.sql file on every boot):
--   * ADD COLUMN IF NOT EXISTS is a no-op once the column exists.

ALTER TABLE searches
    ADD COLUMN IF NOT EXISTS stages JSONB NOT NULL DEFAULT '{}'::jsonb;
