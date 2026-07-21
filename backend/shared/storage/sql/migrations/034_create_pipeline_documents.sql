-- Per-(pipeline, document) indexing state. This is the pipeline-owned
-- counterpart to a Dataset's canonical document: chunking/embedding progress
-- for a document *within one pipeline* lives here, never on the Dataset's
-- crawl_targets. Consequences the design depends on:
--   * two pipelines index the same document concurrently, each with its own row;
--   * retrying/rebuilding one pipeline touches only its rows;
--   * deleting a pipeline (CASCADE) drops its rows without touching the
--     Dataset's documents or another pipeline's rows.
CREATE TABLE IF NOT EXISTS pipeline_documents (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pipeline_id   UUID NOT NULL REFERENCES pipeline_runs (id) ON DELETE CASCADE,
    document_id   UUID NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    status        TEXT NOT NULL DEFAULT 'pending',
    error         TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at  TIMESTAMPTZ
);

-- One indexing row per (pipeline, document): chunk_document can re-run
-- idempotently, and two pipelines get two distinct rows for one document.
CREATE UNIQUE INDEX IF NOT EXISTS pipeline_documents_pipeline_doc_key
    ON pipeline_documents (pipeline_id, document_id);

CREATE INDEX IF NOT EXISTS pipeline_documents_pipeline_status_idx
    ON pipeline_documents (pipeline_id, status);
