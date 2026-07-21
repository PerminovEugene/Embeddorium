-- Move ownership of crawl targets and canonical documents from the pipeline run
-- to the Dataset. Both gain a `dataset_id`; the legacy `crawl_targets.pipeline_id`
-- is kept (nullable) only for backward compatibility with existing rows and
-- Qdrant payloads.
--
-- Pure schema + backfill SQL only; no filesystem operations (the parsed-artifact
-- relocation is handled by the application's backward-compatible path resolver,
-- not inside this transactional migration).

ALTER TABLE crawl_targets
    ADD COLUMN IF NOT EXISTS dataset_id UUID REFERENCES datasets (id) ON DELETE CASCADE;

ALTER TABLE documents
    ADD COLUMN IF NOT EXISTS dataset_id UUID REFERENCES datasets (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS crawl_targets_dataset_id_idx
    ON crawl_targets (dataset_id);
CREATE INDEX IF NOT EXISTS documents_dataset_id_idx
    ON documents (dataset_id);

-- Backfill crawl_targets.dataset_id from the legacy pipeline run's dataset
-- snapshot (pipeline_runs.dataset->>'id'). Guard against snapshots without a
-- valid UUID id so the migration never raises on malformed legacy data.
UPDATE crawl_targets ct
SET dataset_id = (pr.dataset ->> 'id')::uuid
FROM pipeline_runs pr
WHERE ct.pipeline_id = pr.id
  AND ct.dataset_id IS NULL
  AND pr.dataset ? 'id'
  AND (pr.dataset ->> 'id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

-- Backfill documents.dataset_id from their (now dataset-scoped) crawl target.
UPDATE documents d
SET dataset_id = ct.dataset_id
FROM crawl_targets ct
WHERE d.crawl_target_id = ct.id
  AND d.dataset_id IS NULL
  AND ct.dataset_id IS NOT NULL;
