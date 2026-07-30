import React from "react";
import { usePipelineForm } from "./PipelineFormContext";
import { Field, NumberInput, Select } from "../ui";
import StageSection, { StageIndexProps } from "./StageSection";
import {
  FUSION_STRATEGIES,
  FusionStrategyId,
  NormalizationId,
  normalizedWeights,
} from "./pipeline";

const NORMALIZATIONS: { value: NormalizationId; label: string }[] = [
  { value: "minmax", label: "Min-max (0–1)" },
  { value: "zscore", label: "Z-score" },
];

// Only shown for Hybrid retrieval. Chooses how the two rankings are
// combined (a pluggable strategy, not baked-in RRF) and how large the fused
// pool passed downstream is. Strategy-specific parameters render dynamically.
const FusionStage: React.FC<StageIndexProps> = ({ index }) => {
  const { pipeline, updatePipeline } = usePipelineForm();
  const { fusion } = pipeline;
  const meta = FUSION_STRATEGIES.find((s) => s.id === fusion.strategy);

  const patchFusion = (patch: Partial<typeof fusion>) =>
    updatePipeline((p) => ({ ...p, fusion: { ...p.fusion, ...patch } }));

  return (
    <StageSection
      index={index}
      title="Fusion"
      description="How the vector and keyword rankings are combined."
    >
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <Field
            label="Fusion strategy"
            htmlFor="fusion-strategy"
            description={meta?.description}
          >
            <Select
              id="fusion-strategy"
              options={FUSION_STRATEGIES.map((s) => ({
                value: s.id,
                label: s.label,
              }))}
              value={fusion.strategy}
              onChange={(e) =>
                patchFusion({ strategy: e.target.value as FusionStrategyId })
              }
            />
          </Field>

          <Field
            label="Fusion candidate pool size"
            htmlFor="fusion-pool"
            description="Max fused candidates passed to the next stage (not the final result count)."
          >
            <NumberInput
              id="fusion-pool"
              min={1}
              step={1}
              value={fusion.candidateLimit}
              onChange={(e) => patchFusion({ candidateLimit: e.target.value })}
            />
          </Field>
        </div>

        {/* Strategy-specific parameters. */}
        {fusion.strategy === "rrf" && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field
              label="Rank constant"
              htmlFor="rrf-rank-constant"
              description="Dampens lower ranks (RRF standard is 60). Higher flattens the weighting."
            >
              <NumberInput
                id="rrf-rank-constant"
                min={1}
                step={1}
                value={fusion.rankConstant}
                onChange={(e) => patchFusion({ rankConstant: e.target.value })}
              />
            </Field>
          </div>
        )}

        {fusion.strategy === "weighted" && (
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label="Vector weight" htmlFor="weight-vector">
                <NumberInput
                  id="weight-vector"
                  min={0}
                  step="0.1"
                  value={fusion.vectorWeight}
                  onChange={(e) => patchFusion({ vectorWeight: e.target.value })}
                />
              </Field>
              <Field label="Keyword weight" htmlFor="weight-keyword">
                <NumberInput
                  id="weight-keyword"
                  min={0}
                  step="0.1"
                  value={fusion.keywordWeight}
                  onChange={(e) => patchFusion({ keywordWeight: e.target.value })}
                />
              </Field>
              <Field
                label="Score normalization"
                htmlFor="weight-normalization"
                description="Applied to each retriever before weighting."
              >
                <Select
                  id="weight-normalization"
                  options={NORMALIZATIONS}
                  value={fusion.normalization}
                  onChange={(e) =>
                    patchFusion({
                      normalization: e.target.value as NormalizationId,
                    })
                  }
                />
              </Field>
            </div>
            <WeightNotice
              vector={fusion.vectorWeight}
              keyword={fusion.keywordWeight}
            />
          </div>
        )}

        {fusion.strategy === "dbsf" && (
          <p className="text-xs text-ink-muted">
            Distribution-Based Score Fusion standardises each retriever's score
            distribution (z-score) and sums them. No parameters to configure — the
            normalisation is the method.
          </p>
        )}

        {fusion.strategy === "union" && (
          <p className="text-xs text-ink-muted">
            Union Only merges and deduplicates candidates without a fusion ranking
            algorithm. The merged order is not a meaningful cross-retriever
            relevance order, so this mode is intended for pipelines where a
            reranker determines the final order.
          </p>
        )}
      </div>
    </StageSection>
  );
};

// The one value the pipeline rewrites is the weight normalisation, so it is
// shown explicitly rather than applied silently.
const WeightNotice: React.FC<{ vector: string; keyword: string }> = ({
  vector,
  keyword,
}) => {
  const norm = normalizedWeights({
    vectorWeight: vector,
    keywordWeight: keyword,
  });
  return (
    <p className="text-xs text-ink-muted">
      Weights are normalised to sum to 1 before use:{" "}
      <span className="font-mono text-ink">
        vector {norm.vector.toFixed(2)} · keyword {norm.keyword.toFixed(2)}
      </span>
      .
    </p>
  );
};

export default FusionStage;
