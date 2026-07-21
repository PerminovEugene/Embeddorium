import React, { useMemo, useState } from "react";
import { EvaluationRun, RunResult } from "../../api/evaluation";
import Card from "../common/Card";

type CaseFilter = "all" | "passed" | "failed" | "low-recall";

interface Props {
  run: EvaluationRun;
}

// Headline metrics, in the order that answers "which pipeline is best?".
// Precision is deliberately absent from the headline row — under non-exhaustive
// annotation an unjudged-but-relevant result would count against a pipeline, so
// promoting it would mislead. It remains visible per query.
const HEADLINE_METRICS = [
  { key: "hitRate", label: "Hit Rate" },
  { key: "recall", label: "Recall" },
  { key: "mrr", label: "MRR" },
  { key: "ndcg", label: "nDCG" },
  { key: "passageCoverage", label: "Passage coverage" },
];

const percent = (value: number | undefined) =>
  value === undefined ? "—" : `${(value * 100).toFixed(1)}%`;

const RunResultsView: React.FC<Props> = ({ run }) => {
  const [filter, setFilter] = useState<CaseFilter>("all");
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [k, setK] = useState(10);

  const pipelines = run.config.pipelines ?? [];
  const kValues = run.config.kValues ?? [1, 3, 5, 10];

  // One row per query, one column per pipeline.
  const rows = useMemo(() => {
    const byQuery = new Map<string, Map<string, RunResult>>();
    for (const result of run.results) {
      const key = result.caseId ?? result.queryText;
      if (!byQuery.has(key)) byQuery.set(key, new Map());
      byQuery.get(key)!.set(String(result.pipelineId), result);
    }
    return [...byQuery.entries()].map(([key, byPipeline]) => ({
      key,
      queryText: [...byPipeline.values()][0]?.queryText ?? "",
      byPipeline,
    }));
  }, [run.results]);

  const visibleRows = useMemo(() => {
    if (filter === "all") return rows;
    return rows.filter((row) => {
      const results = [...row.byPipeline.values()];
      const hits = results.map((r) => Number(r.metrics[`hitRate@${k}`] ?? 0));
      const recalls = results.map((r) => Number(r.metrics[`recall@${k}`] ?? 0));
      if (filter === "passed") return hits.every((h) => h === 1);
      if (filter === "failed") return hits.some((h) => h === 0);
      // "low recall": found something, but missed most expected passages —
      // the cases where a headline Hit Rate hides a real problem.
      return recalls.some((r) => r > 0 && r < 0.5);
    });
  }, [rows, filter, k]);

  return (
    <div className="flex flex-col gap-6">
      {/* Aggregate cards, one per pipeline. */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {pipelines.map((pipeline) => {
          const metrics = run.metrics[pipeline.id];
          if (!metrics) return null;
          const operational = metrics.operational;
          return (
            <Card key={pipeline.id} title={pipeline.name}>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                {HEADLINE_METRICS.map((metric) => (
                  <div key={metric.key}>
                    <dt className="text-xs uppercase tracking-wide text-emd-placeholder">
                      {metric.label}@{k}
                    </dt>
                    <dd className="text-lg font-semibold text-emd-text">
                      {percent(metrics[`${metric.key}@${k}`] as number)}
                    </dd>
                  </div>
                ))}
              </dl>
              {/* Latency sits beside quality, never blended into it: a fast
                  pipeline returning the wrong passages is not a good one. */}
              <div className="mt-4 border-t border-emd-border/15 pt-3 text-xs text-emd-placeholder">
                <span>
                  mean latency {operational?.meanLatencyMs?.toFixed(0) ?? "—"} ms
                </span>
                <span className="mx-2">·</span>
                <span>
                  max {operational?.maxLatencyMs?.toFixed(0) ?? "—"} ms
                </span>
                <span className="mx-2">·</span>
                <span>
                  {operational?.meanResultCount?.toFixed(1) ?? "—"} results/query
                </span>
                {!!operational?.failedQueryCount && (
                  <>
                    <span className="mx-2">·</span>
                    <span className="text-red-600">
                      {operational.failedQueryCount} failed
                    </span>
                  </>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Card title="Per-query comparison" padding="tight">
        <div className="flex flex-wrap items-center gap-3 border-b border-emd-border/15 p-3 text-xs">
          <div className="flex gap-1">
            {(["all", "passed", "failed", "low-recall"] as CaseFilter[]).map(
              (option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setFilter(option)}
                  className={`cursor-pointer rounded-lg px-3 py-1.5 transition-colors ${
                    filter === option
                      ? "bg-emd-primary/20 text-emd-text"
                      : "text-emd-placeholder hover:text-emd-primary"
                  }`}
                >
                  {option}
                </button>
              ),
            )}
          </div>
          <label className="ml-auto flex items-center gap-2 text-emd-placeholder">
            K
            <select
              value={k}
              onChange={(e) => setK(Number(e.target.value))}
              className="rounded border border-emd-border/25 bg-white px-2 py-1 text-emd-text"
            >
              {kValues.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Wide table scrolls inside its own container so the page never
            overflows horizontally. */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead>
              <tr className="border-b border-emd-border/15 text-left text-xs uppercase tracking-wide text-emd-placeholder">
                <th className="p-3">Query</th>
                {pipelines.map((pipeline) => (
                  <th key={pipeline.id} className="p-3">
                    {pipeline.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <React.Fragment key={row.key}>
                  <tr className="border-b border-emd-border/5 align-top">
                    <td className="max-w-xs p-3 text-emd-text">
                      {row.queryText}
                    </td>
                    {pipelines.map((pipeline) => {
                      const result = row.byPipeline.get(pipeline.id);
                      if (!result) return <td key={pipeline.id} className="p-3">—</td>;
                      if (result.error) {
                        return (
                          <td key={pipeline.id} className="p-3 text-red-600">
                            failed
                          </td>
                        );
                      }
                      const hit = Number(result.metrics[`hitRate@${k}`] ?? 0);
                      const recall = Number(result.metrics[`recall@${k}`] ?? 0);
                      const mrr = Number(result.metrics[`mrr@${k}`] ?? 0);
                      // Rank of the first relevant result, recovered from MRR —
                      // "at what rank did the answer appear?" is the question
                      // users actually ask.
                      const firstRelevantRank = mrr > 0 ? Math.round(1 / mrr) : null;
                      const expandKey = `${row.key}:${pipeline.id}`;
                      return (
                        <td key={pipeline.id} className="p-3">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedKey(
                                expandedKey === expandKey ? null : expandKey,
                              )
                            }
                            className="cursor-pointer text-left"
                          >
                            <span
                              className={
                                hit === 1 ? "text-emerald-600" : "text-red-600"
                              }
                            >
                              {hit === 1 ? "hit" : "miss"}
                            </span>
                            <span className="ml-2 text-xs text-emd-placeholder">
                              recall {percent(recall)}
                            </span>
                            {firstRelevantRank && (
                              <span className="ml-2 text-xs text-emd-placeholder/80">
                                first @ rank {firstRelevantRank}
                              </span>
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>

                  {/* Drill-down: the retrieved results and why each matched. */}
                  {pipelines.map((pipeline) => {
                    const expandKey = `${row.key}:${pipeline.id}`;
                    if (expandedKey !== expandKey) return null;
                    const result = row.byPipeline.get(pipeline.id);
                    if (!result) return null;
                    return (
                      <tr key={expandKey} className="bg-emd-background/5">
                        <td colSpan={pipelines.length + 1} className="p-4">
                          <p className="mb-3 text-xs uppercase tracking-wide text-emd-placeholder">
                            {pipeline.name} — retrieved results
                          </p>
                          <ul className="space-y-2">
                            {result.results.map((hit) => (
                              <li
                                key={`${hit.rank}-${hit.chunkId}`}
                                className={`rounded-lg border p-3 ${
                                  hit.match.matched
                                    ? "border-emerald-500/40 bg-emerald-500/10"
                                    : "border-emd-border/20"
                                }`}
                              >
                                <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-emd-placeholder">
                                  <span className="font-semibold text-emd-text/80">
                                    #{hit.rank}
                                  </span>
                                  <span>score {hit.score?.toFixed(4) ?? "—"}</span>
                                  {hit.startOffset !== null && (
                                    <span>
                                      chunk {hit.startOffset}–{hit.endOffset}
                                    </span>
                                  )}
                                  {hit.sourceUrl && (
                                    <span className="truncate">{hit.sourceUrl}</span>
                                  )}
                                </div>
                                {/* The match explanation: matched or not, which
                                    judgment, and how much it covered. */}
                                <p
                                  className={`text-xs ${
                                    hit.match.matched
                                      ? "text-emerald-700"
                                      : "text-emd-placeholder"
                                  }`}
                                >
                                  {hit.match.matched
                                    ? `matched ground truth — ${hit.match.reason} (grade ${hit.match.grade})`
                                    : `no match — ${hit.match.reason}`}
                                </p>
                                {hit.chunkText && (
                                  <p className="mt-2 line-clamp-3 text-xs text-emd-text/70">
                                    {hit.chunkText.slice(0, 300)}
                                  </p>
                                )}
                              </li>
                            ))}
                          </ul>
                          {result.latencyMs !== null && (
                            <p className="mt-3 text-xs text-emd-placeholder/80">
                              search latency {result.latencyMs.toFixed(0)} ms
                            </p>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Provenance: what exactly was executed, so a run stays interpretable. */}
      <Card title="Run configuration & provenance">
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs uppercase tracking-wide text-emd-placeholder">
              Retrieval
            </dt>
            <dd className="text-emd-text">
              {String(run.config.searchConfig?.searchMethod ?? "semantic")} · top K{" "}
              {String(run.config.searchConfig?.topK ?? "—")}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-emd-placeholder">
              Match policy
            </dt>
            <dd className="text-emd-text">
              {run.config.matchPolicy?.mode ?? "coverage"} ·{" "}
              {Math.round((run.config.matchPolicy?.minCoverage ?? 0.5) * 100)}% of
              expected passage
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-emd-placeholder">
              Corpus
            </dt>
            <dd className="break-all font-mono text-xs text-emd-text/70">
              gen {run.corpusGeneration} ·{" "}
              {run.corpusFingerprint?.slice(0, 16) ?? "—"}…
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-emd-placeholder">
              Completed
            </dt>
            <dd className="text-emd-text">
              {run.completedAt
                ? new Date(run.completedAt).toLocaleString()
                : run.status}
            </dd>
          </div>
        </dl>
      </Card>
    </div>
  );
};

export default RunResultsView;
