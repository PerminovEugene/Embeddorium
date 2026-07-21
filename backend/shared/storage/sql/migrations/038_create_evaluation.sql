-- The retrieval-evaluation domain: Evaluation Sets, Cases, Relevance Judgments,
-- Runs and Run Results.
--
-- The organising principle of this schema is that ground truth belongs to the
-- *prepared Dataset corpus*, never to a pipeline. Nothing in evaluation_sets,
-- evaluation_cases or relevance_judgments references a pipeline, a chunker, an
-- embedding model, a vector index or a chunk id. A judgment is (document,
-- canonical character span, grade) — which is exactly why the same ground truth
-- can score any number of pipelines with different chunk boundaries.

-- --------------------------------------------------------------------------
-- Evaluation Set: a reusable retrieval benchmark owned by one prepared Dataset.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS evaluation_sets (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    -- An Evaluation Set never spans several Datasets: its judgments are offsets
    -- into *this* Dataset's documents. CASCADE because judgments into a deleted
    -- corpus are meaningless, not merely stale.
    dataset_id  UUID NOT NULL REFERENCES datasets (id) ON DELETE CASCADE,

    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',

    -- Corpus provenance pinned at creation (see migration 037). Compared against
    -- the Dataset's current values to decide whether this set is stale.
    corpus_generation  INTEGER NOT NULL DEFAULT 0,
    corpus_fingerprint TEXT,

    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS evaluation_sets_dataset_id_idx
    ON evaluation_sets (dataset_id);

-- --------------------------------------------------------------------------
-- Evaluation Case: one Search Query + its expected evidence in the Dataset.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS evaluation_cases (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    evaluation_set_id UUID NOT NULL REFERENCES evaluation_sets (id) ON DELETE CASCADE,

    -- The reusable Search Query this case evaluates. RESTRICT: a query that is
    -- referenced by an Evaluation Case may not be deleted out from under it —
    -- unlike search history, a case without its query has no meaning. The
    -- service layer turns the resulting integrity error into a clear 409.
    query_id          UUID NOT NULL REFERENCES search_queries (id) ON DELETE RESTRICT,

    -- Set only when the user explicitly asserts the Dataset contains no answer.
    -- Distinguishes "deliberately empty" from "not annotated yet", which the
    -- metrics must treat very differently.
    no_relevant_passage BOOLEAN NOT NULL DEFAULT false,

    notes      TEXT NOT NULL DEFAULT '',
    position   INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One case per query per set: the same information need must not be annotated
-- twice within one benchmark.
CREATE UNIQUE INDEX IF NOT EXISTS evaluation_cases_set_query_key
    ON evaluation_cases (evaluation_set_id, query_id);

CREATE INDEX IF NOT EXISTS evaluation_cases_set_idx
    ON evaluation_cases (evaluation_set_id, position);

-- --------------------------------------------------------------------------
-- Relevance Judgment: one ground-truth passage in a canonical parsed document.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS relevance_judgments (
    id      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id UUID NOT NULL REFERENCES evaluation_cases (id) ON DELETE CASCADE,

    -- The canonical parsed Dataset document. Never a chunk.
    document_id UUID NOT NULL REFERENCES documents (id) ON DELETE CASCADE,

    -- Canonical character offsets into the document's parsed text: start
    -- inclusive, end exclusive. The universal reference — every parser format
    -- has character offsets, so matching never depends on one document format.
    start_offset INTEGER NOT NULL,
    end_offset   INTEGER NOT NULL,

    -- The exact selected text plus its sha256. The integrity marker: re-slicing
    -- the document at [start_offset, end_offset) and re-hashing detects that the
    -- underlying text moved or changed, even when the corpus fingerprint alone
    -- would not localise it. `quote` also lets the UI render the passage without
    -- loading the whole document.
    quote      TEXT NOT NULL,
    quote_hash TEXT NOT NULL,

    -- Optional structural location (heading, section id, XML path) when the
    -- parser exposes stable block identifiers. Advisory only: it enriches
    -- explanations and future structural matching, but offsets remain
    -- authoritative so evaluation never depends on one format.
    structural_path TEXT,

    -- Graded relevance, stored as the internal numeric mapping:
    --   3 = highly relevant, 2 = relevant, 1 = partially relevant.
    grade INTEGER NOT NULL DEFAULT 2,

    note       TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT relevance_judgments_span_valid CHECK (
        start_offset >= 0 AND end_offset > start_offset
    ),
    CONSTRAINT relevance_judgments_grade_valid CHECK (grade BETWEEN 1 AND 3)
);

-- The same span may not be judged twice for one case.
CREATE UNIQUE INDEX IF NOT EXISTS relevance_judgments_case_span_key
    ON relevance_judgments (case_id, document_id, start_offset, end_offset);

CREATE INDEX IF NOT EXISTS relevance_judgments_case_idx
    ON relevance_judgments (case_id);
CREATE INDEX IF NOT EXISTS relevance_judgments_document_idx
    ON relevance_judgments (document_id);

-- --------------------------------------------------------------------------
-- Evaluation Run: one execution of a set against one or more pipelines.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS evaluation_runs (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    evaluation_set_id UUID NOT NULL REFERENCES evaluation_sets (id) ON DELETE CASCADE,

    -- Denormalised from the set so a run's corpus provenance is readable even
    -- if the set is later re-pinned to a newer corpus.
    dataset_id         UUID NOT NULL REFERENCES datasets (id) ON DELETE CASCADE,
    corpus_generation  INTEGER NOT NULL DEFAULT 0,
    corpus_fingerprint TEXT,

    status TEXT NOT NULL DEFAULT 'pending',
    error  TEXT,

    -- Immutable execution snapshot: selected pipelines (id + name), retrieval
    -- method, top-K, fusion and reranking configuration, and the matching
    -- policy. This is what makes a completed run reproducible and inspectable
    -- after the pipelines, queries or set have moved on.
    config JSONB NOT NULL DEFAULT '{}'::jsonb,

    -- Aggregate metrics keyed by pipeline id.
    metrics JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at   TIMESTAMPTZ,
    completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS evaluation_runs_set_idx
    ON evaluation_runs (evaluation_set_id, created_at DESC);

-- --------------------------------------------------------------------------
-- Evaluation Run Result: one (run, pipeline, case) outcome.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS evaluation_run_results (
    id     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id UUID NOT NULL REFERENCES evaluation_runs (id) ON DELETE CASCADE,

    -- Deliberately NOT a foreign key to pipeline_runs. A completed Evaluation
    -- Run is a historical record: deleting the pipeline it scored must not
    -- delete the evidence of how it scored. pipeline_name preserves the label.
    pipeline_id   UUID NOT NULL,
    pipeline_name TEXT NOT NULL DEFAULT '',

    -- Nullable so a case deleted from the set does not erase the run that
    -- scored it; query_text below keeps the row self-describing.
    case_id    UUID REFERENCES evaluation_cases (id) ON DELETE SET NULL,
    query_id   UUID,
    query_text TEXT NOT NULL DEFAULT '',

    -- Retrieved hits in rank order, each annotated with its matching decision
    -- (matched judgment id, overlap, coverage, grade used). This is the
    -- per-result explanation the UI drills into.
    results JSONB NOT NULL DEFAULT '[]'::jsonb,

    -- Per-query metrics (hit_rate, recall, mrr, ndcg, passage_coverage, ...).
    metrics JSONB NOT NULL DEFAULT '{}'::jsonb,

    latency_ms          DOUBLE PRECISION,
    rerank_latency_ms   DOUBLE PRECISION,
    result_count        INTEGER NOT NULL DEFAULT 0,
    error               TEXT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS evaluation_run_results_run_idx
    ON evaluation_run_results (run_id, pipeline_id);
