-- Discovered-link extraction is a Dataset preparation concern that runs when a
-- source is parsed — it must not depend on a chunker. Links are therefore keyed
-- to the canonical parsed document (source_document_id), not to a pipeline's
-- chunk (source_chunk_id, which stays nullable for backward compatibility with
-- pre-split rows).
--
-- Add a document-scoped uniqueness index so parse-time upserts dedup on
-- (source_document_id, normalized_url). The legacy (source_chunk_id,
-- normalized_url) index is left in place; it simply no longer participates in
-- the new flow (new rows have a NULL source_chunk_id).
CREATE UNIQUE INDEX IF NOT EXISTS discovered_links_document_url_key
    ON discovered_links (source_document_id, normalized_url);
