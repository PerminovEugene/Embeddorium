import React, { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { controlClass, IconButton } from "./ui";
import { useFormContext } from "./FormContext";
import { fetchSearchablePipelineRuns } from "../api/pipelineRuns";
import { PipelineRun } from "./types";

const runLabel = (run: PipelineRun): string =>
  `${run.name} · ${run.group} (${run.embedProvider}/${run.embedModel})`;

const RunSelector: React.FC = () => {
  const { state, setSelectedRun } = useFormContext();
  const { selectedRun } = state;

  const [runs, setRuns] = useState<PipelineRun[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadRuns = () => {
    setLoading(true);
    setError(null);
    fetchSearchablePipelineRuns()
      .then((loaded) => {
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
