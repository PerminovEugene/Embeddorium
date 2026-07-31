import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchPrepConfig,
  prepareDataset,
  updatePrepConfig,
} from "../../api/datasets";
import {
  DatasetArtifactOutcome,
  fetchDatasetSourceArtifacts,
} from "../../api/datasetArtifacts";
import { useRefreshOn } from "../../hooks/usePolling";
import ActorChain from "../actor-settings/ActorChain";
import {
  ActorConfigMap,
  ActorDef,
  SettingField,
  SettingValue,
} from "../actor-settings/types";
import PreparationBadge from "./PreparationBadge";
import { prepActorChain, prepActorFields } from "./prepActors";
import { Dataset, PrepConfig } from "./types";
import { Badge, Button, ConfirmDialog, FormLayout } from "../ui";
import { ArrowRight, Play, Save } from "lucide-react";

type OutcomeCounts = Record<DatasetArtifactOutcome, number>;

interface DatasetPreparationPanelProps {
  dataset: Dataset;
  // Per-actor strategy configs discovered from GET /actor-configs; supplies
  // every plugin-backed preparation actor's settings fields.
  actorConfigs: ActorConfigMap;
  // Called with the updated dataset whenever preparation state changes, so the
  // page can refresh its list.
  onDatasetChange: (dataset: Dataset) => void;
  // Opens the Preparation results tab, where the per-source detail lives.
  onViewResults?: () => void;
  // Changes on each tick of the page's poll timer while this dataset is
  // preparing, and once when the run settles. The dataset itself is refreshed
  // by that same poll, so this panel only re-reads its per-source progress.
  refreshToken?: string | null;
}

// Configure and run a dataset's source preparation, and watch its progress.
//
// Preparation is what produces the canonical parsed documents pipelines index,
// so this panel owns everything that used to sit on the pipeline form: parser
// selection, fetch/TLS settings, keyword filtering and crawl scope.
const DatasetPreparationPanel: React.FC<DatasetPreparationPanelProps> = ({
  dataset,
  actorConfigs,
  onDatasetChange,
  onViewResults,
  refreshToken = null,
}) => {
  const [config, setConfig] = useState<PrepConfig | null>(null);
  const [counts, setCounts] = useState<OutcomeCounts | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Server message shown when re-preparing would delete relevance judgments;
  // set while the forced re-confirmation dialog is open.
  const [forcePrompt, setForcePrompt] = useState<string | null>(null);

  const isPreparing = dataset.preparationStatus === "preparing";

  // Load the stored config whenever the selected dataset changes. The server
  // returns it fully resolved, so every field has a value to render.
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setNotice(null);
    fetchPrepConfig(dataset.id)
      .then((cfg) => {
        if (active) setConfig(cfg);
      })
      .catch((err) => {
        console.error("Failed to load preparation config:", err);
        if (active) setError("Failed to load preparation config");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [dataset.id]);

  // Only the tally is wanted here — the per-source rows are the Preparation
  // results tab's job, so ask for the smallest page that still carries
  // `outcomeCounts`. The counts are computed server-side over every source, so
  // they stay true for a dataset holding tens of thousands of them.
  const loadCounts = useCallback(async () => {
    try {
      const page = await fetchDatasetSourceArtifacts(dataset.id, { limit: 1 });
      setCounts(page.outcomeCounts ?? null);
    } catch (err) {
      console.error("Failed to load preparation progress:", err);
    }
  }, [dataset.id]);

  useEffect(() => {
    void loadCounts();
  }, [loadCounts]);

  // Sources move through fetch/filter/parse one at a time, so the tally is only
  // true at the moment it was fetched — re-read it on every poll while the run
  // is in flight, and once when it settles.
  useRefreshOn(refreshToken, () => void loadCounts());

  const sourceType = dataset.sourceType;

  // Each preparation actor plus the fields its resolved strategy declares.
  const chain = useMemo<ActorDef[]>(
    () =>
      prepActorChain(sourceType).map((actor) => ({
        ...actor,
        settings: prepActorFields(actorConfigs, actor.key, sourceType),
      })),
    [actorConfigs, sourceType]
  );

  const getSetting = (actorKey: string, field: SettingField): SettingValue => {
    const stored = config?.[actorKey]?.[field.key];
    return (stored as SettingValue | undefined) ?? field.default;
  };

  const setSetting = (
    actorKey: string,
    settingKey: string,
    value: SettingValue
  ) => {
    setNotice(null);
    setConfig((prev) => ({
      ...(prev ?? {}),
      [actorKey]: { ...(prev?.[actorKey] ?? {}), [settingKey]: value },
    }));
  };

  // Persist every rendered field so the saved config is fully resolved and
  // matches exactly what the form shows.
  //
  // Every field is sent, including untouched ones: `getSetting` falls back to
  // the field default, so a dataset whose stored config is still `{}` renders
  // defaults and saves them explicitly rather than leaving blocks absent.
  const persistConfig = async () => {
    const body: PrepConfig = {};
    for (const actor of chain) {
      body[actor.key] = Object.fromEntries(
        actor.settings.map((f) => [f.key, getSetting(actor.key, f)])
      );
    }
    return updatePrepConfig(dataset.id, body);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await persistConfig();
      onDatasetChange(updated);
      setNotice(
        "Saved. The prepared corpus is now stale — prepare the dataset again before indexing it."
      );
    } catch (err) {
      console.error("Failed to save preparation config:", err);
      setError(
        err instanceof Error ? err.message : "Failed to save preparation config"
      );
    } finally {
      setSaving(false);
    }
  };

  // Preparation replaces the canonical documents, so any relevance judgments
  // annotated against them are deleted with the old corpus. The server refuses
  // rather than doing that silently; on that refusal we surface `forcePrompt`
  // and re-run with `force`, since that annotation work cannot be reconstructed.
  const runPrepare = async (force: boolean) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      // The form is the source of truth for the run about to start. `prepare`
      // takes no body — it runs whatever is stored — so without this an edited
      // crawl scope (Max depth, Follow child links, keyword filters) would be
      // silently ignored and the crawl would use the last saved config, or the
      // model defaults for a dataset that has never been saved.
      //
      // Skipped on the forced retry: the first attempt already persisted it.
      if (!force) {
        try {
          onDatasetChange(await persistConfig());
        } catch (err) {
          console.error("Failed to save preparation config:", err);
          setError(
            err instanceof Error
              ? err.message
              : "Failed to save preparation config"
          );
          return;
        }
      }
      const updated = await prepareDataset(dataset.id, force);
      onDatasetChange(updated);
      await loadCounts();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to start preparation";
      if (!force && message.includes("relevance judgment")) {
        setForcePrompt(message);
      } else {
        console.error("Failed to start preparation:", err);
        setError(message);
      }
    } finally {
      setSaving(false);
    }
  };

  const handlePrepare = () => void runPrepare(false);

  const confirmForce = () => {
    setForcePrompt(null);
    void runPrepare(true);
  };

  return (
    <>
      <FormLayout
        // Preparing is the form's submit: what runs is exactly what is on
        // screen, so Enter starts a run rather than doing nothing.
        onSubmit={(event) => {
          event.preventDefault();
          handlePrepare();
        }}
        actions={
          <>
            <Button
              icon={<Save size={12} />}
              onClick={handleSave}
              disabled={saving || isPreparing || loading}
            >
              Save config
            </Button>
            <Button
              type="submit"
              variant="primary"
              icon={<Play size={12} />}
              loading={saving}
              disabled={isPreparing || loading}
            >
              {isPreparing
                ? "Preparing…"
                : dataset.preparationStatus === "not_prepared"
                  ? "Prepare dataset"
                  : "Re-prepare dataset"}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <PreparationBadge status={dataset.preparationStatus} />
            {dataset.preparedAt && (
              <span className="type-meta text-ink-muted">
                Last prepared {new Date(dataset.preparedAt).toLocaleString()}
              </span>
            )}
            {dataset.preparationGeneration > 0 && (
              <span className="type-meta text-ink-muted">
                Generation {dataset.preparationGeneration}
              </span>
            )}
          </div>

          {error && (
            <p className="text-sm text-danger bg-danger/10 border border-danger/30 rounded-sm px-3 py-2">
              {error}
            </p>
          )}
          {notice && (
            <p className="text-xs text-warn bg-warn/10 border border-warn/30 rounded-sm px-3 py-2">
              {notice}
            </p>
          )}

          {loading ? (
            <p className="text-sm text-ink-muted">
              Loading preparation config…
            </p>
          ) : (
            <>
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <h4 className="type-section-label text-ink-dim">
                    Preparation chain
                  </h4>
                  <span className="type-meta text-ink-muted">
                    {chain.length} stages ·{" "}
                    {sourceType === "web" ? "web crawl" : "local files"}
                  </span>
                </div>
                <p className="type-meta max-w-2xl text-ink-muted">
                  Sources run through these stages in order to become the
                  canonical documents pipelines index. Changing any setting marks
                  the prepared corpus stale.
                </p>
                <ActorChain
                  actors={chain}
                  disabled={isPreparing}
                  getSetting={getSetting}
                  setSetting={(actorKey, field, value) =>
                    setSetting(actorKey, field.key, value)
                  }
                />
              </div>

              <PreparationTally counts={counts} onViewResults={onViewResults} />
            </>
          )}
        </div>
      </FormLayout>

      <ConfirmDialog
        open={forcePrompt !== null}
        title="Re-prepare dataset"
        message={
          <>
            {forcePrompt}
            <br />
            <br />
            Re-prepare and delete them anyway?
          </>
        }
        confirmLabel="Re-prepare"
        busy={saving}
        onConfirm={confirmForce}
        onCancel={() => setForcePrompt(null)}
      />
    </>
  );
};

const count = (n: number) => n.toLocaleString();

/**
 * What the last run made of this dataset's sources.
 *
 * A tally rather than the truncated table this used to be: the per-source rows
 * already have a tab of their own with search, filtering and paging, and a
 * fifty-row slice of a corpus that routinely holds tens of thousands could
 * neither be read nor trusted. The outcome vocabulary is the same one the
 * results tab uses, so the two views can't describe the same run differently.
 */
const PreparationTally: React.FC<{
  counts: OutcomeCounts | null;
  onViewResults?: () => void;
}> = ({ counts, onViewResults }) => {
  if (!counts) return null;
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  if (total === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h4 className="type-section-label text-ink-dim">Sources</h4>
        {onViewResults && (
          <button
            type="button"
            onClick={onViewResults}
            className="type-meta flex cursor-pointer items-center gap-1 text-accent hover:text-accent-bright"
          >
            Open preparation results
            <ArrowRight size={11} aria-hidden />
          </button>
        )}
      </div>
      {/* Outcomes that are zero are left off: an amber "0 filtered out" reads
          as a problem at a glance and there is nothing behind it. `prepared`
          always shows, because zero prepared sources is the thing a reader most
          needs to see. */}
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone="neutral">
          {count(total)} source{total === 1 ? "" : "s"}
        </Badge>
        <Badge tone="ok">{count(counts.prepared)} prepared</Badge>
        {counts.filtered_out > 0 && (
          <Badge tone="warn">{count(counts.filtered_out)} filtered out</Badge>
        )}
        {counts.skipped > 0 && (
          <Badge tone="neutral">{count(counts.skipped)} skipped</Badge>
        )}
        {counts.failed > 0 && (
          <Badge tone="danger">{count(counts.failed)} failed</Badge>
        )}
        {counts.in_progress > 0 && (
          <Badge tone="accent" dot>
            {count(counts.in_progress)} in progress
          </Badge>
        )}
      </div>
    </div>
  );
};

export default DatasetPreparationPanel;
