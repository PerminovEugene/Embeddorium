// The staged search-pipeline configuration model, shared by the form UI and
// the request serialization. The pipeline is four explicit stages —
// retrieval -> fusion -> reranking -> output — so it is always clear which
// candidate/result limit governs which stage (the old flat "Top K" made that
// impossible to tell).
//
// Numeric fields are held as **strings** in form state so the number inputs can
// be typed/cleared smoothly; they are parsed at validation and serialization
// time. This module is intentionally pure (no React) so the transitions,
// validation, migration and serialization are unit-testable.

export type RetrievalMode = "vector" | "keyword" | "hybrid";
export type FusionStrategyId = "rrf" | "dbsf" | "weighted" | "union";
export type NormalizationId = "minmax" | "zscore";

export interface RetrievalFormConfig {
  mode: RetrievalMode;
  vectorCandidateLimit: string;
  keywordCandidateLimit: string;
}

export interface FusionFormConfig {
  strategy: FusionStrategyId;
  candidateLimit: string;
  // RRF
  rankConstant: string;
  // Weighted
  vectorWeight: string;
  keywordWeight: string;
  normalization: NormalizationId;
}

export interface RerankingFormConfig {
  enabled: boolean;
  providerId: string | null;
}

export interface OutputFormConfig {
  resultLimit: string;
}

export interface PipelineConfig {
  retrieval: RetrievalFormConfig;
  fusion: FusionFormConfig;
  reranking: RerankingFormConfig;
  output: OutputFormConfig;
}

export const FUSION_STRATEGIES: {
  id: FusionStrategyId;
  label: string;
  description: string;
}[] = [
  {
    id: "rrf",
    label: "Reciprocal Rank Fusion",
    description:
      "Combines the two rankings by position. Robust default — ignores the retrievers' incomparable score scales.",
  },
  {
    id: "dbsf",
    label: "Distribution-Based Score Fusion",
    description:
      "Standardises each retriever's score distribution (z-score) and sums them, keeping score shape rather than just rank.",
  },
  {
    id: "weighted",
    label: "Weighted Score Fusion",
    description:
      "Normalises each retriever's scores, then combines them with the weights below.",
  },
  {
    id: "union",
    label: "Union Only",
    description:
      "Merges and deduplicates the candidates without a fusion ranking. Intended for pipelines where a reranker sets the final order.",
  },
];

export const DEFAULT_RANK_CONSTANT = 60;

export function defaultPipeline(): PipelineConfig {
  return {
    retrieval: {
      mode: "vector",
      vectorCandidateLimit: "50",
      keywordCandidateLimit: "50",
    },
    fusion: {
      strategy: "rrf",
      candidateLimit: "30",
      rankConstant: String(DEFAULT_RANK_CONSTANT),
      vectorWeight: "0.5",
      keywordWeight: "0.5",
      normalization: "minmax",
    },
    reranking: { enabled: false, providerId: null },
    output: { resultLimit: "10" },
  };
}

// ---- integer helpers ------------------------------------------------------ //

/** Parse a positive integer, or null when the value is empty/non-integer/<=0. */
export function toPositiveInt(value: string): number | null {
  if (value.trim() === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return null;
  return n;
}

function intOr(value: string, fallback: number): number {
  return toPositiveInt(value) ?? fallback;
}

// ---- derived counts ------------------------------------------------------- //

/** Upper bound on candidates leaving retrieval (sum of both for hybrid). */
export function retrievalInputLimit(p: PipelineConfig): number {
  const v = intOr(p.retrieval.vectorCandidateLimit, 0);
  const k = intOr(p.retrieval.keywordCandidateLimit, 0);
  if (p.retrieval.mode === "hybrid") return v + k;
  if (p.retrieval.mode === "keyword") return k;
  return v;
}

/** Candidates leaving fusion (or retrieval, for non-hybrid modes). */
export function fusedPoolLimit(p: PipelineConfig): number {
  if (p.retrieval.mode === "hybrid") {
    return Math.min(intOr(p.fusion.candidateLimit, 0), retrievalInputLimit(p));
  }
  return retrievalInputLimit(p);
}

/**
 * Candidates entering the final (output) stage — i.e. the reranker's input when
 * reranking is on. Derived, never stored: it always follows the previous active
 * stage.
 */
export function finalStageInputLimit(p: PipelineConfig): number {
  return fusedPoolLimit(p);
}

// ---- request serialization ------------------------------------------------ //

/**
 * Build the nested `configuration` payload the backend `/search` expects.
 * Inactive stages are omitted so the request reflects the effective pipeline
 * (no fusion for non-hybrid, no reranker fields when disabled).
 */
export function toWireConfig(p: PipelineConfig): Record<string, unknown> {
  const mode = p.retrieval.mode;
  const retrieval: Record<string, unknown> = { mode };
  if (mode === "vector" || mode === "hybrid") {
    retrieval.vector = { candidateLimit: intOr(p.retrieval.vectorCandidateLimit, 0) };
  }
  if (mode === "keyword" || mode === "hybrid") {
    retrieval.keyword = { candidateLimit: intOr(p.retrieval.keywordCandidateLimit, 0) };
  }

  const config: Record<string, unknown> = {
    retrieval,
    output: { resultLimit: intOr(p.output.resultLimit, 0) },
  };

  if (mode === "hybrid") {
    config.fusion = {
      strategy: p.fusion.strategy,
      candidateLimit: intOr(p.fusion.candidateLimit, 0),
      parameters: fusionParameters(p.fusion),
    };
  }

  if (p.reranking.enabled) {
    config.reranking = { enabled: true, providerId: p.reranking.providerId };
  }

  return config;
}

/**
 * Read a stored/wire `configuration` back into editable form state — the
 * inverse of {@link toWireConfig}, and the mirror of the backend's
 * `parse_config`, which accepts the same three shapes.
 *
 * Used wherever a past configuration becomes the starting point for the next
 * one (adopting a previous evaluation run's settings, or a search already tuned
 * in the Search Lab). Tolerant by design: a config written by an older build,
 * or one that has been hand-edited into nonsense, degrades field-by-field to
 * the defaults rather than throwing. Losing one parameter is recoverable;
 * failing to open the form is not — and the user sees every resolved value in
 * the form before anything runs, so a silently-defaulted field cannot execute
 * unnoticed.
 *
 * Note the deliberate asymmetry between "no config" and "an empty config".
 * A null/garbage input has nothing to mirror, so the form's own defaults are
 * the honest starting point; an empty *object* is a real configuration that the
 * backend resolves through its legacy path to DEFAULT_TOP_K, so it resolves the
 * same way here. Showing the form's richer defaults for that case would display
 * a pipeline different from the one the stored run actually executed.
 */
export function fromWireConfig(config: unknown): PipelineConfig {
  const base = defaultPipeline();
  if (!config || typeof config !== "object") return base;
  const raw = config as Record<string, unknown>;

  // The legacy flat shape has no stage keys at all; hand it to the migration
  // that already encodes the documented searchMethod/topK mapping.
  const isStaged = ["retrieval", "fusion", "reranking", "output"].some(
    (key) => key in raw,
  );
  if (!isStaged) {
    return migrateLegacyForm({
      searchMethod: str(raw.searchMethod ?? raw.search_method),
      topK: str(raw.topK ?? raw.top_n),
      useReranking: Boolean(raw.useReranking ?? raw.use_reranking),
      rerankerProviderId:
        str(raw.rerankerProviderId ?? raw.reranker_provider_id) || null,
      rerankerTopK: str(raw.rerankerTopK ?? raw.reranker_top_k),
    });
  }

  const retrieval = obj(raw.retrieval);
  const fusion = obj(raw.fusion);
  const parameters = obj(fusion.parameters);
  const reranking = obj(raw.reranking);
  const output = obj(raw.output);

  const mode = retrieval.mode;
  return {
    retrieval: {
      mode:
        mode === "vector" || mode === "keyword" || mode === "hybrid"
          ? mode
          : base.retrieval.mode,
      vectorCandidateLimit: count(
        obj(retrieval.vector).candidateLimit,
        base.retrieval.vectorCandidateLimit,
      ),
      keywordCandidateLimit: count(
        obj(retrieval.keyword).candidateLimit,
        base.retrieval.keywordCandidateLimit,
      ),
    },
    fusion: {
      strategy: FUSION_STRATEGIES.some((s) => s.id === fusion.strategy)
        ? (fusion.strategy as FusionStrategyId)
        : base.fusion.strategy,
      candidateLimit: count(fusion.candidateLimit, base.fusion.candidateLimit),
      rankConstant: count(parameters.rankConstant, base.fusion.rankConstant),
      vectorWeight: numeric(parameters.vectorWeight, base.fusion.vectorWeight),
      keywordWeight: numeric(
        parameters.keywordWeight,
        base.fusion.keywordWeight,
      ),
      normalization:
        parameters.normalization === "zscore" ||
        parameters.normalization === "minmax"
          ? parameters.normalization
          : base.fusion.normalization,
    },
    reranking: {
      enabled: Boolean(reranking.enabled),
      // A provider id is carried over verbatim; the Reranking stage clears it
      // if that provider no longer exists, which is also how "reranking needs
      // an available provider" stays enforced for an adopted config.
      providerId: str(reranking.providerId) || null,
    },
    output: {
      resultLimit: count(output.resultLimit, base.output.resultLimit),
    },
  };
}

const obj = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

const str = (value: unknown): string =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : "";

/** A stage limit as form text, falling back when it is not a positive integer. */
const count = (value: unknown, fallback: string): string => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? String(n) : fallback;
};

/** A weight as form text, falling back when it is not a finite number. */
const numeric = (value: unknown, fallback: string): string => {
  const n = Number(value);
  return Number.isFinite(n) && value !== null && value !== "" ? String(n) : fallback;
};

function fusionParameters(f: FusionFormConfig): Record<string, unknown> {
  if (f.strategy === "rrf") {
    return { rankConstant: intOr(f.rankConstant, DEFAULT_RANK_CONSTANT) };
  }
  if (f.strategy === "weighted") {
    return {
      vectorWeight: Number(f.vectorWeight) || 0,
      keywordWeight: Number(f.keywordWeight) || 0,
      normalization: f.normalization,
    };
  }
  // dbsf / union take no parameters.
  return {};
}

/** Weights renormalised to sum to 1 — communicated to the user, never silent. */
export function normalizedWeights(
  f: Pick<FusionFormConfig, "vectorWeight" | "keywordWeight">
): {
  vector: number;
  keyword: number;
} {
  const v = Math.max(Number(f.vectorWeight) || 0, 0);
  const k = Math.max(Number(f.keywordWeight) || 0, 0);
  const total = v + k;
  if (total <= 0) return { vector: 0.5, keyword: 0.5 };
  return { vector: v / total, keyword: k / total };
}

// ---- execution plan ------------------------------------------------------- //

export interface ExecutionPlanRow {
  kind: "vector" | "keyword" | "fusion" | "reranking" | "output";
  label: string;
  count: number;
  unit: "candidates" | "results";
}

export interface ExecutionPlan {
  rows: ExecutionPlanRow[];
  // e.g. "50 vector + 50 keyword → RRF 30 → top 5"
  compact: string;
}

const STRATEGY_SHORT: Record<FusionStrategyId, string> = {
  rrf: "RRF",
  dbsf: "DBSF",
  weighted: "Weighted",
  union: "Union",
};

/** Live description of the effective pipeline; omits inactive stages. */
export function executionPlan(p: PipelineConfig): ExecutionPlan {
  const rows: ExecutionPlanRow[] = [];
  const compactParts: string[] = [];
  const mode = p.retrieval.mode;

  const vectorN = intOr(p.retrieval.vectorCandidateLimit, 0);
  const keywordN = intOr(p.retrieval.keywordCandidateLimit, 0);

  if (mode === "vector" || mode === "hybrid") {
    rows.push({
      kind: "vector",
      label: "Vector search",
      count: vectorN,
      unit: "candidates",
    });
  }
  if (mode === "keyword" || mode === "hybrid") {
    rows.push({
      kind: "keyword",
      label: "Keyword search",
      count: keywordN,
      unit: "candidates",
    });
  }

  if (mode === "hybrid") {
    compactParts.push(`${vectorN} vector + ${keywordN} keyword`);
    const pool = fusedPoolLimit(p);
    rows.push({
      kind: "fusion",
      label: `${strategyLabel(p.fusion.strategy)} fusion`,
      count: pool,
      unit: "candidates",
    });
    compactParts.push(`${STRATEGY_SHORT[p.fusion.strategy]} ${pool}`);
  } else {
    compactParts.push(
      mode === "vector" ? `${vectorN} vector` : `${keywordN} keyword`,
    );
  }

  const resultN = intOr(p.output.resultLimit, 0);
  if (p.reranking.enabled) {
    rows.push({
      kind: "reranking",
      label: "Reranking",
      count: finalStageInputLimit(p),
      unit: "candidates",
    });
  }
  rows.push({
    kind: "output",
    label: "Final results",
    count: resultN,
    unit: "results",
  });
  compactParts.push(`top ${resultN}`);

  return { rows, compact: compactParts.join(" → ") };
}

function strategyLabel(id: FusionStrategyId): string {
  return STRATEGY_SHORT[id];
}

// ---- legacy migration ----------------------------------------------------- //

// The pre-refactor flat configuration fields, as stored in historical search
// and evaluation records before the staged pipeline existed.
export interface LegacyFormFields {
  searchMethod?: string;
  topK?: string;
  useReranking?: boolean;
  rerankerProviderId?: string | null;
  rerankerTopK?: string;
}

/**
 * Migrate the old flat form state onto the staged pipeline. Documented rules,
 * mirroring the backend `_migrate_legacy` so a historical config resolves to
 * the same pipeline in the UI and API:
 *   semantic/embedding -> vector; keyword -> keyword; hybrid -> hybrid + RRF.
 * Reranking (hybrid + useReranking) carries the provider and makes rerankerTopK
 * the final result count.
 */
export function migrateLegacyForm(legacy: LegacyFormFields): PipelineConfig {
  const base = defaultPipeline();
  const topK = legacy.topK && legacy.topK.trim() !== "" ? legacy.topK : "10";
  const method = (legacy.searchMethod ?? "semantic").toLowerCase();

  if (method === "keyword" || method === "bm25") {
    return {
      ...base,
      retrieval: { ...base.retrieval, mode: "keyword", keywordCandidateLimit: topK },
      output: { resultLimit: topK },
    };
  }
  if (method === "hybrid") {
    const reranking =
      legacy.useReranking && legacy.rerankerProviderId
        ? { enabled: true, providerId: legacy.rerankerProviderId }
        : { enabled: false, providerId: null };
    const resultLimit =
      reranking.enabled && legacy.rerankerTopK && legacy.rerankerTopK.trim() !== ""
        ? legacy.rerankerTopK
        : topK;
    return {
      ...base,
      retrieval: {
        mode: "hybrid",
        vectorCandidateLimit: topK,
        keywordCandidateLimit: topK,
      },
      fusion: { ...base.fusion, strategy: "rrf", candidateLimit: topK },
      reranking,
      output: { resultLimit },
    };
  }
  // semantic / embedding / anything else -> vector
  return {
    ...base,
    retrieval: { ...base.retrieval, mode: "vector", vectorCandidateLimit: topK },
    output: { resultLimit: topK },
  };
}
