import React, { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { EvaluationRun, RunResult, RunResultHit } from "../../api/evaluation";
import { executionPlan, fromWireConfig } from "../search-config/pipeline";
import {
  Badge,
  EmptyState,
  KeyValueList,
  MetricCard,
  MetricGrid,
  Panel,
  PanelBody,
  PanelHeader,
  Select,
  Toolbar,
  cx,
} from "../ui";

type CaseFilter = "all" | "passed" | "failed" | "low-recall";

interface Props {
  run: EvaluationRun;
}

// Headline metrics, in the order that answers "which pipeline is best?".
// Precision is deliberately absent from the headline row — under non-exhaustive
// annotation an unjudged-but-relevant result would count against a pipeline, so
// promoting it would mislead. It remains visible per query.
const HEADLINE_METRICS = [
  { key: "hitRate", label: "hit rate" },
  { key: "recall", label: "recall" },
  { key: "mrr", label: "MRR" },
  { key: "ndcg", label: "nDCG" },
  { key: "passageCoverage", label: "passage cov" },
];

const FILTERS: { id: CaseFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "passed", label: "Hit everywhere" },
  { id: "failed", label: "Missed somewhere" },
  { id: "low-recall", label: "Low recall" },
];

const percent = (value: number | undefined | null): string =>
  value === undefined || value === null || Number.isNaN(value)
    ? "—"
    : `${(value * 100).toFixed(1)}%`;

/**
 * Where each pipeline landed the answer, as a strip of ranks.
 *
 * This is the one thing a table of averaged percentages cannot say. "Recall 60%"
 * is the same number whether the relevant passages came back at ranks 1–3 or at
 * ranks 8–10, and those are entirely different pipelines to ship. One cell per
 * returned result, in rank order, lit where the result matched ground truth —
 * so the *shape* of a retrieval is readable at a glance and comparable down a
 * column without reading a single number.
 */
const RankRibbon: React.FC<{ hits: RunResultHit[]; limit?: number }> = ({
  hits,
  limit = 20,
}) => {
  const shown = hits.slice(0, limit);
  const hidden = hits.length - shown.length;
  const matchedRanks = hits.filter((h) => h.match.matched).map((h) => h.rank);

  return (
    <span
      className="flex items-center gap-2"
      // The visual carries the information, so it needs a text equivalent.
      role="img"
      aria-label={
        matchedRanks.length
          ? `${hits.length} results; matched at rank ${matchedRanks.join(", ")}`
          : `${hits.length} results; no matches`
      }
    >
      {/* Cells are capped rather than stretched: a strip that fills its column
          reads as a progress bar, and its width would then depend on the table
          layout rather than on how many results came back. Fixed-width cells
          make two rows directly comparable. */}
      <span aria-hidden className="flex min-w-0 gap-px">
        {shown.map((hit) => (
          <span
            key={hit.rank}
            title={`#${hit.rank} — ${hit.match.reason}`}
            className={cx(
              "h-3.5 w-2 shrink-0 rounded-[1px]",
              hit.match.matched
                ? // Grade 3 is a full-strength hit; a partial grade reads as a
                  // weaker one rather than as an equal success.
                  hit.match.grade >= 3
                  ? "bg-ok"
                  : "bg-ok/55"
                : hit.startOffset === null
                  ? // The chunker recorded no canonical offsets, so this result
                    // could not be judged either way. Never scored as a miss,
                    // and never drawn as one.
                    "bg-line-strong"
                  : "bg-line",
            )}
          />
        ))}
      </span>
      {hidden > 0 && (
        <span aria-hidden className="type-meta shrink-0 text-ink-muted">
          +{hidden}
        </span>
      )}
    </span>
  );
};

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

  // With two or more pipelines the first is the baseline every other is read
  // against; on its own there is nothing to compare, so no deltas are shown.
  const baselineId = pipelines.length > 1 ? pipelines[0].id : null;

  return (
    <div className="flex flex-col gap-3">
      {/* Aggregate scores, one panel per pipeline. Only splits into columns
          when there is something to compare against. */}
      <div
        className={cx(
          "grid grid-cols-1 gap-3",
          pipelines.length > 1 && "xl:grid-cols-2",
        )}
      >
        {pipelines.map((pipeline, index) => {
          const metrics = run.metrics[pipeline.id];
          if (!metrics) return null;
          const operational = metrics.operational;
          const baseline = baselineId ? run.metrics[baselineId] : null;

          return (
            <Panel key={pipeline.id}>
              <PanelHeader
                title={pipeline.name}
                actions={
                  baselineId &&
                  (pipeline.id === baselineId ? (
                    <Badge tone="neutral">baseline</Badge>
                  ) : (
                    <Badge tone="secondary">vs baseline</Badge>
                  ))
                }
              />
              <PanelBody>
                <MetricGrid>
                  {HEADLINE_METRICS.map((metric) => {
                    const value = Number(metrics[`${metric.key}@${k}`]);
                    const base = baseline
                      ? Number(baseline[`${metric.key}@${k}`])
                      : NaN;
                    // Expressed in percentage points, the unit the value above
                    // is already in — a "+12%" that meant a relative change
                    // would be a different and much larger number.
                    const delta =
                      index > 0 && Number.isFinite(value) && Number.isFinite(base)
                        ? Number(((value - base) * 100).toFixed(1))
                        : null;
                    return (
                      <MetricCard
                        key={metric.key}
                        label={`${metric.label}@${k}`}
                        value={
                          Number.isFinite(value)
                            ? `${(value * 100).toFixed(1)}%`
                            : null
                        }
                        delta={delta}
                        tone={index === 0 ? "neutral" : "secondary"}
                      />
                    );
                  })}
                </MetricGrid>

                {/* Latency sits beside quality, never blended into it: a fast
                    pipeline returning the wrong passages is not a good one. */}
                <p className="type-meta mt-2.5 border-t border-line pt-2 text-ink-muted">
                  <span className="font-mono tabular-nums">
                    {operational?.meanLatencyMs?.toFixed(0) ?? "—"} ms
                  </span>{" "}
                  mean ·{" "}
                  <span className="font-mono tabular-nums">
                    {operational?.maxLatencyMs?.toFixed(0) ?? "—"} ms
                  </span>{" "}
                  max ·{" "}
                  <span className="font-mono tabular-nums">
                    {operational?.meanResultCount?.toFixed(1) ?? "—"}
                  </span>{" "}
                  results/query
                  {!!operational?.failedQueryCount && (
                    <>
                      {" · "}
                      <span className="text-danger">
                        {operational.failedQueryCount} failed
                      </span>
                    </>
                  )}
                </p>
              </PanelBody>
            </Panel>
          );
        })}
      </div>

      <Panel>
        <PanelHeader
          title="Per-query results"
          description="Each strip is one returned ranking, rank 1 on the left. Lit cells matched a marked passage."
        />
        <Toolbar>
          <div className="flex flex-wrap items-center gap-0.5">
            {FILTERS.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={filter === option.id}
                onClick={() => setFilter(option.id)}
                className={cx(
                  "cursor-pointer rounded-sm px-2 py-1 text-xs transition-colors duration-150",
                  filter === option.id
                    ? "bg-secondary/15 text-ink"
                    : "text-ink-dim hover:bg-surface-raised hover:text-ink",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
          <span className="type-meta ml-auto flex items-center gap-2 text-ink-muted">
            <label htmlFor="run-k">Metrics at K</label>
            <Select
              id="run-k"
              className="w-16"
              options={kValues.map((value) => ({
                value: String(value),
                label: String(value),
              }))}
              value={String(k)}
              onChange={(e) => setK(Number(e.target.value))}
            />
          </span>
        </Toolbar>

        {visibleRows.length === 0 ? (
          <EmptyState
            size="inline"
            title="No queries match this filter"
            description="Widen the filter to see the rest of the run."
          />
        ) : (
          /* Wide table scrolls inside its own container so the page never
             overflows horizontally. */
          <div className="overflow-x-auto">
            <table className="w-full min-w-[44rem] border-collapse">
              <thead>
                <tr className="border-b border-line text-left">
                  <th className="type-section-label px-3 py-2 text-ink-muted">
                    Query
                  </th>
                  {pipelines.map((pipeline) => (
                    <th
                      key={pipeline.id}
                      className="type-section-label px-3 py-2 text-ink-muted"
                    >
                      {pipeline.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <React.Fragment key={row.key}>
                    <tr className="border-b border-line align-top">
                      <td className="max-w-xs px-3 py-2 text-sm text-ink">
                        {row.queryText}
                      </td>
                      {pipelines.map((pipeline) => {
                        const result = row.byPipeline.get(pipeline.id);
                        if (!result) {
                          return (
                            <td
                              key={pipeline.id}
                              className="px-3 py-2 text-ink-muted"
                            >
                              —
                            </td>
                          );
                        }
                        if (result.error) {
                          return (
                            <td
                              key={pipeline.id}
                              className="px-3 py-2 text-sm text-danger"
                              title={result.error}
                            >
                              search failed
                            </td>
                          );
                        }
                        const hit = Number(result.metrics[`hitRate@${k}`] ?? 0);
                        const recall = Number(result.metrics[`recall@${k}`] ?? 0);
                        const mrr = Number(result.metrics[`mrr@${k}`] ?? 0);
                        // Rank of the first relevant result, recovered from MRR
                        // — "at what rank did the answer appear?" is the
                        // question users actually ask.
                        const firstRank = mrr > 0 ? Math.round(1 / mrr) : null;
                        const expandKey = `${row.key}:${pipeline.id}`;
                        const expanded = expandedKey === expandKey;

                        return (
                          <td key={pipeline.id} className="px-3 py-2">
                            <button
                              type="button"
                              aria-expanded={expanded}
                              onClick={() =>
                                setExpandedKey(expanded ? null : expandKey)
                              }
                              className="flex w-full cursor-pointer flex-col gap-1 text-left"
                            >
                              <RankRibbon hits={result.results} />
                              <span className="type-meta flex items-center gap-1.5 text-ink-muted">
                                <ChevronRight
                                  aria-hidden
                                  size={11}
                                  className={cx(
                                    "shrink-0 transition-transform duration-150",
                                    expanded && "rotate-90",
                                  )}
                                />
                                <span
                                  className={hit === 1 ? "text-ok" : "text-danger"}
                                >
                                  {hit === 1 ? "hit" : "miss"}
                                </span>
                                <span className="font-mono tabular-nums">
                                  recall {percent(recall)}
                                </span>
                                {firstRank && (
                                  <span className="font-mono tabular-nums">
                                    first @{firstRank}
                                  </span>
                                )}
                              </span>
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
                        <tr key={expandKey} className="border-b border-line">
                          <td
                            colSpan={pipelines.length + 1}
                            className="bg-surface-app px-3 py-3"
                          >
                            <p className="type-section-label mb-2 text-ink-muted">
                              {pipeline.name} — retrieved results
                            </p>
                            <ul className="flex flex-col gap-1.5">
                              {result.results.map((hit) => (
                                <li
                                  key={`${hit.rank}-${hit.chunkId}`}
                                  className={cx(
                                    "rounded-sm border px-2.5 py-2",
                                    hit.match.matched
                                      ? "border-ok/40 bg-ok/8"
                                      : "border-line bg-surface-panel",
                                  )}
                                >
                                  <div className="type-meta mb-1 flex flex-wrap items-center gap-2 text-ink-muted">
                                    <span className="font-mono font-semibold text-ink-dim">
                                      #{hit.rank}
                                    </span>
                                    <span className="font-mono tabular-nums">
                                      {hit.score?.toFixed(4) ?? "—"}
                                    </span>
                                    {hit.startOffset !== null && (
                                      <span className="font-mono tabular-nums">
                                        chars {hit.startOffset}–{hit.endOffset}
                                      </span>
                                    )}
                                    {hit.sourceUrl && (
                                      <span
                                        className="min-w-0 truncate"
                                        title={hit.sourceUrl}
                                      >
                                        {hit.sourceUrl}
                                      </span>
                                    )}
                                  </div>
                                  {/* The match explanation: matched or not,
                                      which judgment, and how much it covered. */}
                                  <p
                                    className={cx(
                                      "type-meta",
                                      hit.match.matched
                                        ? "text-ok"
                                        : "text-ink-muted",
                                    )}
                                  >
                                    {hit.match.matched
                                      ? `matched ground truth — ${hit.match.reason} (grade ${hit.match.grade})`
                                      : `no match — ${hit.match.reason}`}
                                  </p>
                                  {hit.chunkText && (
                                    <p className="mt-1.5 line-clamp-3 text-xs text-ink-dim">
                                      {hit.chunkText.slice(0, 300)}
                                    </p>
                                  )}
                                </li>
                              ))}
                            </ul>
                            {result.latencyMs !== null && (
                              <p className="type-meta mt-2 text-ink-muted">
                                search latency{" "}
                                <span className="font-mono tabular-nums">
                                  {result.latencyMs.toFixed(0)} ms
                                </span>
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
        )}
      </Panel>

      {/* Provenance: what exactly was executed, so a run stays interpretable
          long after the set, the queries or the pipelines have moved on. */}
      <Panel>
        <PanelHeader
          title="Provenance"
          description="The immutable snapshot this run was scored under."
        />
        <PanelBody>
          <KeyValueList
            entries={[
              {
                label: "Search configuration",
                value: executionPlan(fromWireConfig(run.config.searchConfig))
                  .compact,
              },
              {
                label: "Match policy",
                value: `${run.config.matchPolicy?.mode ?? "coverage"} · a chunk must cover ${Math.round(
                  (run.config.matchPolicy?.minCoverage ?? 0.5) * 100,
                )}% of the marked passage`,
              },
              {
                label: "Corpus",
                value: `generation ${run.corpusGeneration} · ${
                  run.corpusFingerprint?.slice(0, 16) ?? "—"
                }…`,
              },
              {
                label: "Completed",
                value: run.completedAt
                  ? new Date(run.completedAt).toLocaleString()
                  : run.status,
              },
            ]}
          />
        </PanelBody>
      </Panel>
    </div>
  );
};

export default RunResultsView;
