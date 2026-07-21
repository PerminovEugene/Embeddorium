-- Datasets own source preparation (validate/fetch/parse/filter/discovered-links)
-- and the canonical parsed corpus. Record the preparation lifecycle and the
-- Dataset-owned preparation config here so a prepared Dataset is a reusable
-- boundary that any number of pipelines can index without re-fetching/re-parsing.
ALTER TABLE datasets
    ADD COLUMN IF NOT EXISTS preparation_status TEXT NOT NULL DEFAULT 'not_prepared',
    ADD COLUMN IF NOT EXISTS prepared_at        TIMESTAMPTZ,
    -- DatasetPreparationConfig snapshot (validate_source/fetch_source/
    -- parse_source/filter_documents/schedule_discovered_links). Defaults fill
    -- any missing block, so an empty object is a fully-valid config.
    ADD COLUMN IF NOT EXISTS prep_config        JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS datasets_preparation_status_idx
    ON datasets (preparation_status);
