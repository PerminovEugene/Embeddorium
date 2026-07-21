-- Corpus identity for a prepared Dataset.
--
-- Evaluation ground truth points at canonical character offsets inside parsed
-- Dataset documents. Those offsets are only meaningful against the exact corpus
-- they were annotated on: re-preparing a Dataset can re-fetch, re-parse and
-- renumber everything, at which point a stored span may silently designate
-- different text.
--
-- The repository has no immutable Dataset revisions, and introducing them would
-- be far heavier than this feature needs. The lightest reliable provenance
-- marker is used instead, in two parts:
--
--   preparation_generation - a monotonic counter bumped every time preparation
--     starts. Cheap, always available, and enough to detect "this Dataset was
--     prepared again since you annotated".
--   corpus_fingerprint - sha256 over the sorted (document_id, text_hash) pairs
--     of the prepared corpus. Detects the case the counter cannot: preparation
--     ran again but produced byte-identical canonical text, in which case the
--     existing judgments are still perfectly valid and must NOT be flagged
--     stale. Without the fingerprint every re-preparation would force pointless
--     re-annotation.
--
-- An Evaluation Set pins both at creation time; staleness is then a comparison
-- against the Dataset's current values rather than a versioning subsystem.
--
-- Idempotent: IF NOT EXISTS guards every column.

ALTER TABLE datasets
    ADD COLUMN IF NOT EXISTS preparation_generation INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS corpus_fingerprint     TEXT;
