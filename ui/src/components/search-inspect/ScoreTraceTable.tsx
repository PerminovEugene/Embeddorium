import React, { useState } from "react";
import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { Badge, cx } from "../ui";
import {
  ChunkTrace,
  RELEVANCE_STAGES,
  TRACE_STAGE_DESCRIPTIONS,
  TRACE_STAGE_LABELS,
  TraceStage,
  previousStage,
  rankDelta,
} from "./trace";

interface ScoreTraceTableProps {
  traces: ChunkTrace[];
  stages: TraceStage[];
  highlighted: string | null;
  onHighlight: (chunkKey: string | null) => void;
  // Stages that ran but passed their input through. Their column header must
  // not keep claiming to explain a score the stage never computed.
  degradedStages?: TraceStage[];
}

// What a degraded stage's column actually contains, replacing the description
// of what it would have contained.
const DEGRADED_DESCRIPTION =
  "This stage did not run to completion — it passed the previous stage's " +
  "ranking through unchanged, so these scores are the previous stage's.";

// Scores across stages are not on one scale (cosine, BM25, RRF, cross-encoder),
// so they are formatted to a fixed width for scanning rather than normalised —
// normalising would imply a comparability that does not exist.
const formatScore = (score: number | null): string =>
  score === null ? "—" : Math.abs(score) < 0.001 ? score.toExponential(2) : score.toFixed(4);

const RankDelta: React.FC<{ delta: number | null }> = ({ delta }) => {
  if (delta === null) return null;
  if (delta === 0)
    return (
      <span className="inline-flex items-center gap-0.5 text-2xs text-ink-muted">
        <Minus size={9} aria-hidden />0
      </span>
    );
  // Rank is 0-best, so a negative delta is a promotion.
  const climbed = delta < 0;
  return (
    <span
      className={cx(
        "inline-flex items-center gap-0.5 text-2xs tabular-nums",
        climbed ? "text-ok" : "text-warn",
      )}
      title={`${climbed ? "Climbed" : "Dropped"} ${Math.abs(delta)} place${
        Math.abs(delta) === 1 ? "" : "s"
      } from the previous stage`}
    >
      {climbed ? <ArrowUp size={9} aria-hidden /> : <ArrowDown size={9} aria-hidden />}
      {Math.abs(delta)}
    </span>
  );
};

const StageCell: React.FC<{
  trace: ChunkTrace;
  stage: TraceStage;
  stages: TraceStage[];
}> = ({ trace, stage, stages }) => {
  const entry = trace.entries[stage];
  if (!entry)
    return (
      <td className="border-b border-line px-2 py-1.5 text-center align-top text-ink-muted">
        <span title="This stage never saw this chunk">·</span>
      </td>
    );

  const from = previousStage(stages, stage);
  const delta = from ? rankDelta(trace, from, stage) : null;
  const entered = from && !trace.entries[from] ? true : false;

  return (
    <td className="border-b border-line px-2 py-1.5 align-top">
      <div className="flex flex-col items-end gap-0.5">
        <span className="font-mono text-xs tabular-nums text-ink">
          {formatScore(entry.score)}
        </span>
        <span className="flex items-center gap-1">
          <span className="font-mono text-2xs tabular-nums text-ink-dim">
            #{entry.rank + 1}
          </span>
          {entered ? (
            <span
              className="text-2xs text-secondary"
              title="Entered the ranking at this stage — it was not in the previous one"
            >
              new
            </span>
          ) : (
            <RankDelta delta={delta} />
          )}
        </span>
      </div>
    </td>
  );
};

/**
 * One row per candidate chunk, one column per pipeline stage, each cell showing
 * that stage's score, the rank it implied, and how far the chunk moved.
 *
 * The table deliberately keeps rows for candidates that were *dropped* — a
 * retrieval pipeline is as much defined by what it discards as by what it
 * returns, and a dropped-but-high-scoring chunk is the most useful row on the
 * page when tuning.
 */
const ScoreTraceTable: React.FC<ScoreTraceTableProps> = ({
  traces,
  stages,
  highlighted,
  onHighlight,
  degradedStages = [],
}) => {
  const [expanded, setExpanded] = useState<string | null>(null);

  return (
    // The table is the scroll region of its panel, in both axes: the stage
    // columns run wider than a half-screen panel, and the candidate pool runs
    // longer than any screen. A sticky header is what keeps a score in row 40
    // attached to the stage that produced it.
    <div className="h-full overflow-auto">
      <table className="w-full min-w-[720px] border-collapse text-sm">
        <thead className="sticky top-0 z-10">
          <tr className="bg-surface-raised">
            <th className="border-b border-line bg-surface-raised px-2 py-1.5 text-left text-xs font-medium text-ink-dim">
              #
            </th>
            <th className="border-b border-line bg-surface-raised px-2 py-1.5 text-left text-xs font-medium text-ink-dim">
              Chunk
            </th>
            {stages.map((stage) => {
              const degraded = degradedStages.includes(stage);
              return (
                <th
                  key={stage}
                  className="border-b border-line bg-surface-raised px-2 py-1.5 text-right text-xs font-medium text-ink-dim whitespace-nowrap"
                >
                  {/* Native title rather than the `Tooltip` component: these
                      explanations run to a couple of sentences, and `Tooltip` is
                      a nowrap bubble that would run off the panel. */}
                  <span
                    title={
                      degraded
                        ? DEGRADED_DESCRIPTION
                        : TRACE_STAGE_DESCRIPTIONS[stage]
                    }
                    className={cx(
                      "cursor-help border-b border-dotted",
                      degraded
                        ? "border-warn/50 text-warn"
                        : RELEVANCE_STAGES.includes(stage)
                          ? "border-line-strong text-ink-dim"
                          : "border-line-strong text-ink-muted",
                    )}
                  >
                    {degraded
                      ? `${TRACE_STAGE_LABELS[stage]} (no-op)`
                      : TRACE_STAGE_LABELS[stage]}
                  </span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {traces.map((trace) => {
            const isOpen = expanded === trace.chunkKey;
            return (
              <tr
                key={trace.chunkKey}
                onMouseEnter={() => onHighlight(trace.chunkKey)}
                onMouseLeave={() => onHighlight(null)}
                className={cx(
                  "transition-colors",
                  highlighted === trace.chunkKey && "bg-accent-active",
                  trace.finalRank === null && "opacity-60",
                )}
              >
                <td className="border-b border-line px-2 py-1.5 align-top font-mono text-xs tabular-nums whitespace-nowrap">
                  {trace.finalRank !== null ? (
                    <span className="text-ink">{trace.finalRank + 1}</span>
                  ) : (
                    <span
                      className="text-ink-muted"
                      title="Retrieved as a candidate but not returned"
                    >
                      —
                    </span>
                  )}
                </td>
                <td className="border-b border-line px-2 py-1.5 align-top">
                  <button
                    type="button"
                    onClick={() =>
                      setExpanded(isOpen ? null : trace.chunkKey)
                    }
                    className="block w-full cursor-pointer text-left"
                    title={isOpen ? "Click to collapse" : "Click to expand"}
                  >
                    {/* No `block` on the clamped branch, and the clamp on a
                        span rather than on the button: `line-clamp-2` works by
                        setting `display: -webkit-box`, and Tailwind emits
                        `.block` after it — so a `block line-clamp-2` element
                        silently loses its clamp, which is why every collapsed
                        row here used to print its chunk in full.

                        A rem cap when open, not a vh one: this cell lives
                        inside a height-bounded panel, and a vh cap there fights
                        the panel and grows a second scrollbar. */}
                    <span
                      className={cx(
                        "font-mono text-xs leading-5 break-words whitespace-pre-wrap text-ink/90",
                        isOpen
                          ? "block max-h-[var(--scroll-sm)] overflow-y-auto"
                          : "line-clamp-2",
                      )}
                    >
                      {trace.chunkText || trace.chunkId || "—"}
                    </span>
                  </button>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {trace.foundByVector && (
                      <Badge tone="accent">dense</Badge>
                    )}
                    {trace.foundByKeyword && (
                      <Badge tone="secondary">bm25</Badge>
                    )}
                    {trace.chunkIndex !== null && (
                      <span className="text-2xs text-ink-muted">
                        chunk #{trace.chunkIndex}
                      </span>
                    )}
                  </div>
                </td>
                {stages.map((stage) => (
                  <StageCell
                    key={stage}
                    trace={trace}
                    stage={stage}
                    stages={stages}
                  />
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};

export default ScoreTraceTable;
