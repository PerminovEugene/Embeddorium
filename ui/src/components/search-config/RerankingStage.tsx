import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { usePipelineForm } from "./PipelineFormContext";
import { fetchAllProviders } from "../../api/providers";
import { Provider } from "../providers/types";
import { Field, IconButton, Select, Toggle } from "../ui";
import StageSection, { StageIndexProps } from "./StageSection";
import { finalStageInputLimit } from "./pipeline";

// One-line label: name + provider type + model, so cross-encoders backed by
// different models are distinguishable at a glance.
const providerLabel = (p: Provider): string => {
  const model = p.config.model_name;
  return `${p.name} · ${p.providerType}${model ? ` (${model})` : ""}`;
};

// An independent, optional stage (works after any retrieval mode). The
// header switch enables it; when on it collects the cross-encoder provider and
// shows the derived input pool. The number of results it returns is the whole
// operation's "Final results", owned by the Output stage — never presented as a
// reranker-internal parameter.
const RerankingStage: React.FC<StageIndexProps> = ({ index }) => {
  const { pipeline, updatePipeline } = usePipelineForm();
  const { reranking } = pipeline;
  const inputCandidates = finalStageInputLimit(pipeline);

  const [providers, setProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadProviders = () => {
    setLoading(true);
    setError(null);
    fetchAllProviders()
      // Only cross-encoder providers can rerank; the backend rejects anything
      // else, so never offer it here.
      .then((all) => all.filter((p) => p.modelType === "cross-encoder"))
      .then((loaded) => {
        setProviders(loaded);
        // Clear a selection whose provider no longer exists — this is also how
        // "reranking requires an *available* provider" is enforced: a removed
        // provider drops back to no selection, which the validator flags.
        if (
          reranking.providerId &&
          !loaded.some((p) => p.id === reranking.providerId)
        ) {
          updatePipeline((p) => ({
            ...p,
            reranking: { ...p.reranking, providerId: null },
          }));
        }
      })
      .catch((err) => {
        console.error("Failed to load reranker providers:", err);
        setError("Failed to load reranker providers");
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadProviders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = providers.find((p) => p.id === reranking.providerId) ?? null;

  return (
    <StageSection
      index={index}
      title="Reranking"
      description="Optionally re-score the candidates with a cross-encoder."
      muted={!reranking.enabled}
      actions={
        <Toggle
          checked={reranking.enabled}
          onCheckedChange={(enabled) =>
            updatePipeline((p) => ({
              ...p,
              reranking: { ...p.reranking, enabled },
            }))
          }
          label={reranking.enabled ? "Enabled" : "Disabled"}
        />
      }
    >
      {!reranking.enabled ? (
        <p className="text-xs text-ink-muted">
          Disabled — the retrieval/fusion ranking is truncated directly to the
          final results.
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Field
            label="Reranker provider"
            htmlFor="reranker-provider"
            error={
              error ??
              (!loading && providers.length === 0
                ? "No cross-encoder providers configured"
                : undefined)
            }
          >
            <div className="flex items-center gap-2">
              <Select
                id="reranker-provider"
                className="min-w-0 flex-1"
                placeholder={loading ? "Loading…" : "Select a cross-encoder"}
                options={providers.map((p) => ({
                  value: p.id,
                  label: providerLabel(p),
                }))}
                value={reranking.providerId ?? ""}
                onChange={(e) =>
                  updatePipeline((p) => ({
                    ...p,
                    reranking: {
                      ...p.reranking,
                      providerId: e.target.value || null,
                    },
                  }))
                }
              />
              <IconButton
                variant="secondary"
                onClick={loadProviders}
                label="Refresh reranker providers"
                icon={
                  <RefreshCw
                    size={14}
                    className={loading ? "animate-spin" : undefined}
                  />
                }
              />
            </div>
          </Field>

          <Field
            label="Model"
            htmlFor="reranker-model"
            description="Fixed by the selected provider."
          >
            <div
              id="reranker-model"
              className="flex h-7 items-center truncate rounded-sm border border-line bg-surface-input px-2 font-mono text-sm text-ink-dim"
            >
              {selected?.config.model_name ?? "—"}
            </div>
          </Field>

          <Field
            label="Input candidates"
            description="Derived from the previous stage."
          >
            <div className="flex h-7 items-center rounded-sm border border-line bg-surface-input px-2 font-mono tabular-nums text-sm text-ink-dim">
              {inputCandidates}
            </div>
          </Field>
        </div>
      )}
    </StageSection>
  );
};

export default RerankingStage;
