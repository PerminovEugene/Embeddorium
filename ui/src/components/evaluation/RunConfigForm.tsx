import React, { useMemo, useState } from "react";
import { Play } from "lucide-react";
import { CompatiblePipeline, EvaluationRun, EvaluationSet } from "../../api/evaluation";
import { MatchPolicyValues } from "../../hooks/useEvaluationRuns";
import SearchPipelineForm from "../search-config/SearchPipelineForm";
import { PipelineFormProvider } from "../search-config/PipelineFormContext";
import {
  PipelineConfig,
  executionPlan,
} from "../search-config/pipeline";
import { validatePipeline } from "../search-config/validation";
import {
  Badge,
  Button,
  Checkbox,
  Field,
  Panel,
  PanelBody,
  PanelHeader,
  RunStatus,
} from "../ui";
import StartFromMenu from "./StartFromMenu";

interface Props {
  evaluationSet: EvaluationSet | null;
  pipelines: CompatiblePipeline[];
  runs: EvaluationRun[];
  // False when stale judgments block the set; the launch bar explains why.
  runnable: boolean;
  busy: boolean;
  onLaunch: (
    pipelineIds: string[],
    pipeline: PipelineConfig,
    policy: MatchPolicyValues,
  ) => void;
  pipelineConfig: PipelineConfig;
  onPipelineChange: (fn: (prev: PipelineConfig) => PipelineConfig) => void;
}

/**
 * Everything a run is: which indexes to score, how they retrieve, and what
 * counts as a hit.
 *
 * The ordering is the argument. Retrieval settings and the match threshold used
 * to sit in one undifferentiated column of fields, which read as though the
 * threshold were a search parameter. It is not — it is the *scoring* rule, and
 * it is the one setting here that changes the numbers without changing what was
 * retrieved. Two runs with the same pipeline config and different thresholds
 * are measuring the same retrieval against different definitions of "correct",
 * so the two live in separate panels with the boundary drawn between them.
 */
const RunConfigForm: React.FC<Props> = ({
  evaluationSet,
  pipelines,
  runs,
  runnable,
  busy,
  onLaunch,
  pipelineConfig,
  onPipelineChange,
}) => {
  const [selectedPipelineIds, setSelectedPipelineIds] = useState<string[]>([]);
  const [minCoverage, setMinCoverage] = useState(0.5);
  // What the last "Start from" pick was, so an adopted config is acknowledged
  // rather than silently replacing the form's contents.
  const [adopted, setAdopted] = useState<string | null>(null);

  const { errors } = validatePipeline(pipelineConfig);
  const plan = useMemo(() => executionPlan(pipelineConfig), [pipelineConfig]);

  const caseCount = evaluationSet?.annotatedCaseCount ?? 0;
  const searchCount = caseCount * selectedPipelineIds.length;
  const selectable = pipelines.filter((p) => p.selectable);

  // Every reason a run cannot start, in the order the user should fix them.
  const blockers: string[] = [];
  if (selectedPipelineIds.length === 0) blockers.push("Select a pipeline to score.");
  if (caseCount === 0) blockers.push("Annotate at least one query first.");
  if (!runnable) blockers.push("Review the stale judgments before running.");
  blockers.push(...errors);

  const toggle = (id: string) =>
    setSelectedPipelineIds((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );

  const applyPreset = (next: PipelineConfig, source: string) => {
    onPipelineChange(() => next);
    setAdopted(source);
  };

  return (
    <div className="flex flex-col gap-3">
      <Panel>
        <PanelHeader
          title="Pipelines to score"
          description="Only pipelines built over this set's pinned corpus can be compared — a foreign corpus would score zero for reasons unrelated to retrieval quality."
          actions={
            selectedPipelineIds.length > 0 && (
              <Badge tone="accent" mono>
                {selectedPipelineIds.length} selected
              </Badge>
            )
          }
        />
        <PanelBody padding={pipelines.length ? "none" : "default"}>
          {pipelines.length === 0 ? (
            <p className="type-meta text-ink-muted">
              No pipelines built from{" "}
              <span className="text-ink-dim">{evaluationSet?.datasetName}</span>{" "}
              yet. Index this dataset on the Indexing page, then come back.
            </p>
          ) : (
            <ul className="divide-y divide-line">
              {pipelines.map((pipeline) => (
                <li key={pipeline.id} className="px-3 py-2">
                  <Checkbox
                    disabled={!pipeline.selectable}
                    checked={selectedPipelineIds.includes(pipeline.id)}
                    onChange={() => toggle(pipeline.id)}
                    label={
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span
                          className="min-w-0 flex-1 truncate"
                          title={pipeline.name}
                        >
                          {pipeline.name}
                        </span>
                        <RunStatus status={pipeline.status} />
                      </span>
                    }
                  />
                </li>
              ))}
            </ul>
          )}
          {pipelines.length > 0 && selectable.length === 0 && (
            <p className="type-meta border-t border-line px-3 py-2 text-ink-muted">
              None of these have finished indexing yet. A run needs a completed
              pipeline to search.
            </p>
          )}
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader
          title="Search configuration"
          description="Executed through the same search path as the Search Lab, so a benchmark measures what you can actually ship."
          actions={
            <StartFromMenu runs={runs} onApply={applyPreset} disabled={busy} />
          }
        />
        <PanelBody>
          {adopted && (
            <p className="type-meta mb-3 rounded-sm border border-line bg-surface-raised/40 px-2.5 py-1.5 text-ink-dim">
              Loaded from {adopted}. Edit any stage before running.
            </p>
          )}
          <PipelineFormProvider
            value={{ pipeline: pipelineConfig, updatePipeline: onPipelineChange }}
          >
            <SearchPipelineForm />
          </PipelineFormProvider>
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader
          title="Scoring"
          description="How a retrieved chunk is judged against a marked passage. Changes the numbers without changing what was retrieved."
        />
        <PanelBody>
          <div className="max-w-md">
            <Field
              label="Match threshold"
              htmlFor="run-min-coverage"
              description="How much of a marked passage a retrieved chunk must cover to count as a hit. The default rejects trivial one-character overlaps without demanding exact chunk boundaries."
            >
              <div className="flex items-center gap-3">
                <input
                  id="run-min-coverage"
                  type="range"
                  min={0.05}
                  max={1}
                  step={0.05}
                  value={minCoverage}
                  onChange={(e) => setMinCoverage(Number(e.target.value))}
                  className="min-w-0 flex-1 accent-[var(--color-secondary)]"
                />
                <output
                  htmlFor="run-min-coverage"
                  className="w-12 shrink-0 text-right font-mono text-sm tabular-nums text-ink"
                >
                  {Math.round(minCoverage * 100)}%
                </output>
              </div>
            </Field>
          </div>
        </PanelBody>
      </Panel>

      {/* The launch bar states the cost before charging it: a run is N queries
          against M pipelines, each one a real search. */}
      <Panel tone="raised">
        <div className="flex flex-wrap items-center gap-3 px-3 py-2.5">
          <div className="min-w-0 flex-1">
            {blockers.length > 0 ? (
              <p className="type-meta text-warn">{blockers[0]}</p>
            ) : (
              <p className="type-meta text-ink-dim">
                <span className="font-mono tabular-nums text-ink">
                  {searchCount}
                </span>{" "}
                searches —{" "}
                <span className="font-mono tabular-nums">{caseCount}</span>{" "}
                annotated {caseCount === 1 ? "query" : "queries"} ×{" "}
                <span className="font-mono tabular-nums">
                  {selectedPipelineIds.length}
                </span>{" "}
                {selectedPipelineIds.length === 1 ? "pipeline" : "pipelines"} ·{" "}
                <span className="font-mono text-ink-muted">{plan.compact}</span>{" "}
                · hit at {Math.round(minCoverage * 100)}% coverage
              </p>
            )}
          </div>
          <Button
            variant="primary"
            icon={<Play size={12} />}
            disabled={blockers.length > 0}
            loading={busy}
            onClick={() =>
              onLaunch(selectedPipelineIds, pipelineConfig, { minCoverage })
            }
          >
            Run evaluation
          </Button>
        </div>
      </Panel>
    </div>
  );
};

export default RunConfigForm;
