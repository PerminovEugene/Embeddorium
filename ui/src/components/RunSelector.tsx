import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { controlClass, IconButton } from "./ui";
import { useFormContext } from "./FormContext";
import { SERVER_URL } from "./consts";
import { PipelineRun } from "./types";

const runLabel = (run: PipelineRun): string =>
  `${run.name} · ${run.group} (${run.embedProvider}/${run.embedModel})`;

// Raw shape of GET /pipeline-runs: a bare array whose top-level keys are
// camelCase, but whose nested dataset/actorConfigs snapshots are raw model
// dumps (snake_case). The flat PipelineRun the selector renders is reconstructed
// from those snapshots here.
interface PipelineRunRaw {
  id: string;
  name?: string | null;
  status?: string;
  dataset?: { name?: string; source_type?: string };
  actorConfigs?: {
    chunk_document?: {
      strategy?: string;
      chunk_size?: number;
      chunk_overlap?: number;
    };
    vector_store?: { collection?: string; similarity?: string; dimension?: number | null };
    embed_chunks?: {
      provider?: {
        name?: string;
        provider_type?: string;
        model_name?: string;
        model?: string;
        config?: { model_name?: string };
      };
    };
  };
  createdAt?: string | null;
}

const toRun = (raw: PipelineRunRaw): PipelineRun => {
  const chunk = raw.actorConfigs?.chunk_document ?? {};
  const vector = raw.actorConfigs?.vector_store ?? {};
  const provider = raw.actorConfigs?.embed_chunks?.provider ?? {};
  return {
    id: raw.id,
    name: raw.name?.trim() || raw.dataset?.name || "(unnamed pipeline)",
    group: raw.dataset?.name ?? "(unnamed dataset)",
    sourceType: raw.dataset?.source_type ?? "",
    collection: vector.collection ?? "",
    embedProvider: provider.name ?? provider.provider_type ?? "",
    embedModel:
      provider.config?.model_name ?? provider.model_name ?? provider.model ?? "",
    dimension: vector.dimension ?? null,
    similarity: vector.similarity ?? "",
    chunkStrategy: chunk.strategy ?? "",
    chunkSize: chunk.chunk_size ?? 0,
    chunkOverlap: chunk.chunk_overlap ?? 0,
    createdAt: raw.createdAt ?? null,
  };
};

const RunSelector: React.FC = () => {
  const { state, setSelectedRun } = useFormContext();
  const { selectedRun } = state;

  const [runs, setRuns] = useState<PipelineRun[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadRuns = () => {
    setLoading(true);
    setError(null);
    fetch(`${SERVER_URL}/pipeline-runs`)
      .then((res) => {
        if (!res.ok) throw new Error(`Request failed (${res.status})`);
        return res.json();
      })
      .then((result) => {
        // The endpoint returns a bare array; tolerate a {runs: [...]} wrapper too.
        const raw: PipelineRunRaw[] = Array.isArray(result)
          ? result
          : result?.runs ?? [];
        // Only completed runs have a fully populated vector collection, so
        // pending/running/failed runs are not offered for search.
        const loaded: PipelineRun[] = raw
          .filter((r) => r.status === "completed")
          .map(toRun);
        setRuns(loaded);
        // Re-sync the selected run with the freshly loaded list (its config may
        // have changed), or clear it if it no longer exists.
        if (selectedRun) {
          setSelectedRun(loaded.find((r) => r.id === selectedRun.id) ?? null);
        }
      })
      .catch((err) => {
        console.error("Failed to load pipeline runs:", err);
        setError("Failed to load pipeline runs");
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadRuns();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const run = runs.find((r) => r.id === e.target.value) ?? null;
    setSelectedRun(run);
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label
        htmlFor="pipeline-run"
        className="text-[11px] font-medium text-ink-dim"
      >
        Pipeline run
      </label>
      <div className="flex min-w-0 items-center gap-2">
        <select
          id="pipeline-run"
          className={controlClass}
          value={selectedRun?.id ?? ""}
          onChange={handleChange}
        >
          <option value="">
            {loading ? "Loading…" : "Select a pipeline run"}
          </option>
          {runs.map((run) => (
            <option key={run.id} value={run.id}>
              {runLabel(run)}
            </option>
          ))}
        </select>
        <IconButton
          variant="secondary"
          onClick={loadRuns}
          label="Refresh pipeline runs"
          icon={<RefreshCw size={14} className={loading ? "animate-spin" : undefined} />}
        />
      </div>
      {error && (
        <span role="alert" className="text-[11px] text-danger">
          {error}
        </span>
      )}
      {/* The selected run's metadata is rendered by PipelineContextSummary,
          which sits directly below this selector, so it is not duplicated here. */}
    </div>
  );
};

export default RunSelector;
