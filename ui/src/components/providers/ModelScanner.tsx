import React from "react";
import { Radar, RotateCw } from "lucide-react";
import { useModelScan } from "../../hooks/useModelScan";
import { DiscoveredModel, ModelType, ProviderConfigValue } from "./types";
import { Badge, Button } from "../ui";

interface ModelScannerProps {
  providerType: string;
  // Read lazily, at click time: the scan must use whatever connection values
  // are in the form right now, without re-rendering the form on every keystroke.
  getConfig: () => Record<string, ProviderConfigValue>;
  // The capability being configured. Results are filtered to it.
  modelType: ModelType;
  // Capabilities this provider's scan can positively identify.
  detectableModelTypes: ModelType[];
  // Highlights the row already configured, so a rescan shows what is in use.
  currentModelName: string;
  modelTypeLabel: string;
  onApply: (modelName: string) => void;
}

/**
 * Decides whether a scanned model is a candidate for `modelType`.
 *
 * The server can only rule a model out for a capability it knows how to report.
 * Ollama flags embedders, so a model it does not flag is *not* an embedder and
 * is hidden when configuring embedding. It calls rerankers plain completion
 * models, so under cross-encoder that same silence means nothing and the model
 * stays — while a model it positively calls an embedder is dropped, since one
 * model does not serve both.
 */
const isCandidate = (
  model: DiscoveredModel,
  modelType: ModelType,
  detectable: ModelType[]
): boolean => {
  // The server never answered for this model: it is ruled out of nothing.
  if (model.modelTypes === null) return true;
  if (model.modelTypes.includes(modelType)) return true;
  // Unclaimed, and this capability is one the scan cannot see either way.
  return model.modelTypes.length === 0 && !detectable.includes(modelType);
};

/**
 * "Scan for models" — asks the provider's server what it is serving and offers
 * the models that can serve the capability being configured.
 *
 * Only rendered for provider types whose config advertises
 * `supportsModelDiscovery`, so the control is never shown where it could not
 * work. Results are advisory: nothing is written to the form until a model is
 * picked.
 */
export const ModelScanner: React.FC<ModelScannerProps> = ({
  providerType,
  getConfig,
  modelType,
  detectableModelTypes,
  currentModelName,
  modelTypeLabel,
  onApply,
}) => {
  const { models, scanning, error, scan, clear } = useModelScan();

  // Results belong to the provider type they were read from; switching type
  // makes them meaningless.
  React.useEffect(() => clear(), [providerType, clear]);

  // Recomputed on every capability change, so switching capability re-filters
  // the models already scanned instead of requiring a rescan.
  const candidates = (models ?? []).filter((model) =>
    isCandidate(model, modelType, detectableModelTypes)
  );
  const hidden = (models?.length ?? 0) - candidates.length;

  return (
    <div className="mt-3 rounded-sm border border-line bg-surface-input">
      <div className="flex flex-wrap items-center gap-2 px-2.5 py-2">
        <Button
          size="sm"
          icon={models ? <RotateCw size={12} /> : <Radar aria-hidden size={12} />}
          loading={scanning}
          onClick={() => scan(providerType, getConfig())}
        >
          {models ? "Rescan" : "Scan for models"}
        </Button>
        <p className="min-w-0 flex-1 text-[11px] text-ink-muted">
          {models
            ? `${candidates.length} of ${models.length} model${
                models.length === 1 ? "" : "s"
              } can serve ${modelTypeLabel}` +
              (hidden > 0 ? ` — ${hidden} hidden` : "")
            : `Read the models this server is running instead of typing a name.`}
        </p>
      </div>

      {error && (
        <p
          role="alert"
          className="border-t border-line px-2.5 py-2 font-mono text-[11px] break-words text-danger"
        >
          {error}
        </p>
      )}

      {models && candidates.length === 0 && (
        <p className="border-t border-line px-2.5 py-2 text-[11px] text-ink-muted">
          {models.length === 0
            ? "The server answered, but is serving no models."
            : `None of the ${models.length} models on this server can serve ${modelTypeLabel}.`}
        </p>
      )}

      {candidates.length > 0 && (
        <ul className="max-h-64 overflow-y-auto border-t border-line">
          {candidates.map((model) => (
            <li
              key={model.name}
              className="flex items-start justify-between gap-2 border-b border-line px-2.5 py-1.5 last:border-b-0"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate font-mono text-[11px] text-ink">
                    {model.name}
                  </span>
                  {model.name === currentModelName && (
                    <Badge tone="accent">in use</Badge>
                  )}
                  {/* The server did not confirm this capability, so say so
                      rather than let the row imply that it did. */}
                  {!model.modelTypes?.includes(modelType) && (
                    <Badge tone="neutral">unconfirmed</Badge>
                  )}
                </div>
                {model.description && (
                  <p className="mt-0.5 text-[10px] text-ink-muted">
                    {model.description}
                  </p>
                )}
              </div>
              <Button
                size="sm"
                className="shrink-0"
                onClick={() => onApply(model.name)}
              >
                Use
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
