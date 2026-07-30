-- Move cross-encoder providers off `ollama` and onto the new `rerank_server`.
--
-- The `cross-encoder` capability used to be registered under the `ollama`
-- provider type, so creating a reranker in the UI inherited Ollama's
-- url/port defaults — and Ollama serves no rerank route at any path
-- (/api/rerank, /v1/rerank, /rerank all 404). Every such provider therefore
-- failed on every search and degraded to the un-reranked retrieval ordering.
--
-- The capability now lives under its own `rerank_server` provider type, whose
-- connection points at a server that actually speaks the Jina/Cohere rerank
-- contract (llama.cpp --reranking, Infinity, TEI, vLLM, Jina, Cohere). Existing
-- rows are re-pointed here rather than left orphaned: the registry raises on a
-- provider_type/model_type pair it does not serve, so an un-migrated row would
-- fail its search with "does not support" instead of merely reranking badly.
--
-- Port 11434 is rewritten to the new default 8012. No rerank server listens on
-- 11434 — it is Ollama's port and provably wrong here — so the rewrite cannot
-- clobber a working endpoint, and it leaves a row that works as soon as a local
-- rerank server is up. `url` and `model_name` are left as recorded: the host may
-- well be right, and re-guessing a model name is not the migration's business.
--
-- Idempotency (run_migrations() re-executes every *.sql file on every run): the
-- UPDATE is scoped to provider_type = 'ollama' AND model_type = 'cross-encoder',
-- of which there are none after the first run, so a second run is a no-op.

UPDATE providers
SET
    provider_type = 'rerank_server',
    config = CASE
        WHEN config ->> 'port' = '11434'
            THEN jsonb_set(config, '{port}', '8012'::jsonb)
        ELSE config
    END
WHERE provider_type = 'ollama'
  AND model_type = 'cross-encoder';
