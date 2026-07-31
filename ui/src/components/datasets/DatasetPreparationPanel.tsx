import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  DatasetTarget,
  fetchDatasetTargets,
  fetchPrepConfig,
  prepareDataset,
  updatePrepConfig,
} from "../../api/datasets";
import { useRefreshOn } from "../../hooks/usePolling";
import ActorSection from "../actor-settings/ActorSection";
import {
  ActorConfigMap,
  ActorDef,
  SettingField,
  SettingValue,
} from "../actor-settings/types";
import PreparationBadge from "./PreparationBadge";
import { prepActorChain, prepActorFields } from "./prepActors";
import { Dataset, PrepConfig } from "./types";
import { Button, ConfirmDialog, FormLayout } from "../ui";
import { Play, Save } from "lucide-react";

const TARGET_PAGE_SIZE = 50;

interface DatasetPreparationPanelProps {
  dataset: Dataset;
  // Per-actor strategy configs discovered from GET /actor-configs; supplies
  // every plugin-backed preparation actor's settings fields.
  actorConfigs: ActorConfigMap;
  // Called with the updated dataset whenever preparation state changes, so the
  // page can refresh its list.
  onDatasetChange: (dataset: Dataset) => void;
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
  refreshToken = null,
}) => {
  const [config, setConfig] = useState<PrepConfig | null>(null);
  const [targets, setTargets] = useState<DatasetTarget[]>([]);
  const [targetTotal, setTargetTotal] = useState(0);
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

  const loadTargets = useCallback(async () => {
    try {
      const page = await fetchDatasetTargets(dataset.id, {
        limit: TARGET_PAGE_SIZE,
      });
      setTargets(page.items);
      setTargetTotal(page.total);
    } catch (err) {
      console.error("Failed to load preparation progress:", err);
    }
  }, [dataset.id]);

  useEffect(() => {
    void loadTargets();
  }, [loadTargets]);

  // Sources move through fetch/filter/parse one at a time, so the progress table
  // is only true at the moment it was fetched — re-read it on every poll while
  // the run is in flight, and once when it settles.
  useRefreshOn(refreshToken, () => void loadTargets());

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
      await loadTargets();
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
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <PreparationBadge status={dataset.preparationStatus} />
            {dataset.preparedAt && (
              <span className="text-xs text-ink-muted">
                Last prepared {new Date(dataset.preparedAt).toLocaleString()}
              </span>
            )}
            {dataset.preparationGeneration > 0 && (
              <span className="text-xs text-ink-muted">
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
                <h4 className="type-section-label text-ink-dim">
                  Preparation actors
                </h4>
                <p className="text-xs text-ink-muted">
                  How this dataset's sources are fetched and parsed into canonical
                  documents. Changing anything here invalidates the prepared corpus.
                </p>
                {chain.map((actor) => (
                  <ActorSection
                    key={actor.key}
                    actor={actor}
                    disabled={isPreparing}
                    getSetting={(field) => getSetting(actor.key, field)}
                    setSetting={(field, value) =>
                      setSetting(actor.key, field.key, value)
                    }
                  />
                ))}
              </div>

              <PreparationProgress targets={targets} total={targetTotal} />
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

// Per-source progress through preparation. Empty until a run has been started.
const PreparationProgress: React.FC<{
  targets: DatasetTarget[];
  total: number;
}> = ({ targets, total }) => {
  if (total === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      <h4 className="type-section-label text-ink-dim">
        Sources ({total})
      </h4>
      <div className="overflow-x-auto rounded-md border border-line">
        <table className="min-w-full text-sm">
          <thead className="bg-surface-raised text-left text-xs uppercase tracking-wide text-ink-muted">
            <tr>
              <th className="px-3 py-2 font-semibold">Source</th>
              <th className="px-3 py-2 font-semibold">Status</th>
              <th className="px-3 py-2 font-semibold">Detail</th>
            </tr>
          </thead>
          <tbody>
            {targets.map((t) => (
              <tr key={t.id} className="border-t border-line">
                <td
                  className="px-3 py-2 max-w-md truncate font-mono text-xs"
                  title={t.url}
                >
                  {t.url}
                </td>
                <td className="px-3 py-2">
                  <TargetStatus status={t.status} />
                </td>
                <td className="px-3 py-2 text-xs text-ink-muted">
                  {t.error ?? t.skipReason ?? "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {targets.length < total && (
        <p className="text-xs text-ink-muted">
          Showing the first {targets.length} of {total} sources.
        </p>
      )}
    </div>
  );
};

// Crawl-target statuses are a richer set than the dataset's own lifecycle, so
// they are grouped by prefix rather than enumerated.
const TargetStatus: React.FC<{ status: string }> = ({ status }) => {
  let pill = "bg-accent/10 text-accent border-accent/30";
  if (status === "parsed" || status === "processed") {
    pill = "bg-ok/10 text-ok border-ok/30";
  } else if (status.startsWith("failed")) {
    pill = "bg-danger/10 text-danger border-danger/30";
  } else if (status.startsWith("skipped")) {
    pill = "bg-warn/10 text-warn border-warn/30";
  }
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${pill}`}
    >
      {status}
    </span>
  );
};

export default DatasetPreparationPanel;
