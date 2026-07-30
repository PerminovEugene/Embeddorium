import React from "react";
import { Trash2 } from "lucide-react";
import { EvaluationRun } from "../../api/evaluation";
import { executionPlan, fromWireConfig } from "../search-config/pipeline";
import {
  Button,
  EmptyState,
  IconButton,
  Pagination,
  Panel,
  PanelHeader,
  RunStatus,
  SkeletonRows,
  cx,
} from "../ui";

interface Props {
  runs: EvaluationRun[];
  loading: boolean;
  openRunId: string | null;
  onOpen: (runId: string) => void;
  onDelete: (runId: string) => void;
  busy: boolean;
  total: number;
  limit: number;
  offset: number;
  onLimitChange: (limit: number) => void;
  onOffsetChange: (offset: number) => void;
}

const percent = (value: number | undefined): string =>
  value === undefined || Number.isNaN(value) ? "—" : `${(value * 100).toFixed(0)}%`;

/**
 * Best headline score across the run's pipelines, at the run's largest K.
 *
 * A run row exists to answer "was this any good?" without opening it. Hit rate
 * is the honest one-number summary under non-exhaustive annotation — precision
 * would penalise a pipeline for retrieving relevant-but-unjudged passages.
 */
function bestHitRate(run: EvaluationRun): number | undefined {
  const k = Math.max(...(run.config.kValues ?? [10]));
  const scores = Object.values(run.metrics)
    .map((metrics) => Number(metrics[`hitRate@${k}`]))
    .filter((value) => Number.isFinite(value));
  return scores.length ? Math.max(...scores) : undefined;
}

/**
 * Past runs of this set.
 *
 * Each row carries the *configuration* that produced it, not just the pipeline
 * names. Two runs of the same pipeline under different retrieval settings are
 * the entire point of the page, and a list that showed only names made those
 * two rows indistinguishable — the reader had to open both to tell them apart.
 */
const RunHistoryList: React.FC<Props> = ({
  runs,
  loading,
  openRunId,
  onOpen,
  onDelete,
  busy,
  total,
  limit,
  offset,
  onLimitChange,
  onOffsetChange,
}) => (
  <Panel>
    <PanelHeader
      title="Runs"
      description={`${total} scored ${total === 1 ? "run" : "runs"} of this set`}
    />
    {loading && runs.length === 0 ? (
      <SkeletonRows rows={3} />
    ) : runs.length === 0 ? (
      <EmptyState
        size="inline"
        title="No runs yet"
        description="Configure a run and launch it — the scores land here."
      />
    ) : (
      <ul className="divide-y divide-line">
        {runs.map((run) => {
          const names = (run.config.pipelines ?? []).map((p) => p.name);
          const plan = executionPlan(fromWireConfig(run.config.searchConfig));
          const coverage = run.config.matchPolicy?.minCoverage ?? 0.5;
          const open = run.id === openRunId;

          return (
            <li
              key={run.id}
              className={cx(
                "flex flex-wrap items-center gap-3 px-3 py-2 transition-colors",
                open && "bg-secondary/8",
              )}
            >
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate text-ink">
                    {names.join(" vs ") || "—"}
                  </span>
                  <RunStatus status={run.status} />
                </p>
                <p className="type-meta truncate text-ink-muted">
                  <span className="font-mono">{plan.compact}</span> ·{" "}
                  {run.config.caseCount ?? 0}{" "}
                  {run.config.caseCount === 1 ? "query" : "queries"} · hit at{" "}
                  {Math.round(coverage * 100)}% ·{" "}
                  {run.createdAt
                    ? new Date(run.createdAt).toLocaleString()
                    : "—"}
                </p>
              </div>

              <span className="shrink-0 text-right">
                <span className="block font-mono text-lg tabular-nums text-ink">
                  {percent(bestHitRate(run))}
                </span>
                <span className="type-meta block text-ink-muted">best hit</span>
              </span>

              <span className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="sm"
                  variant={open ? "primary" : "secondary"}
                  disabled={busy}
                  onClick={() => onOpen(run.id)}
                >
                  {open ? "Showing" : "View results"}
                </Button>
                <IconButton
                  variant="ghost"
                  label={`Delete run from ${
                    run.createdAt
                      ? new Date(run.createdAt).toLocaleString()
                      : "this set"
                  }`}
                  disabled={busy}
                  onClick={() => onDelete(run.id)}
                  icon={<Trash2 size={13} />}
                />
              </span>
            </li>
          );
        })}
      </ul>
    )}
    <Pagination
      total={total}
      limit={limit}
      offset={offset}
      onOffsetChange={onOffsetChange}
      onLimitChange={onLimitChange}
      itemLabel="run"
      loading={loading}
    />
  </Panel>
);

export default RunHistoryList;
