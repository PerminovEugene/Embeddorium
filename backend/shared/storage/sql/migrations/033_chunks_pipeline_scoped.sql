-- Chunks are pipeline-owned: the same canonical Dataset document is chunked
-- independently by multiple pipelines, so a chunk is uniquely identified by
-- (pipeline_id, document_id, chunk_index), not (document_id, chunk_index).
-- This is what lets two pipelines index one prepared document without one
-- overwriting the other's chunks.

ALTER TABLE document_chunks
    ADD COLUMN IF NOT EXISTS pipeline_id UUID
        REFERENCES pipeline_runs (id) ON DELETE CASCADE;

-- Backfill pipeline_id for existing chunks from the (pre-split) pipeline that
-- owned the document's crawl target.
UPDATE document_chunks dc
SET pipeline_id = ct.pipeline_id
FROM documents d
JOIN crawl_targets ct ON ct.id = d.crawl_target_id
WHERE dc.document_id = d.id
  AND dc.pipeline_id IS NULL
  AND ct.pipeline_id IS NOT NULL;

-- Re-key uniqueness to include the owning pipeline.
DROP INDEX IF EXISTS document_chunks_doc_idx_key;
CREATE UNIQUE INDEX IF NOT EXISTS document_chunks_pipeline_doc_idx_key
    ON document_chunks (pipeline_id, document_id, chunk_index);

CREATE INDEX IF NOT EXISTS document_chunks_pipeline_id_idx
    ON document_chunks (pipeline_id);
