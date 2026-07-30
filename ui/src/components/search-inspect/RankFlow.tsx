import React, { useMemo } from "react";
import { useElementSize } from "../../hooks/useElementSize";
import { cx } from "../ui";
import { ChunkTrace, TraceStage, TRACE_STAGE_LABELS } from "./trace";

interface RankFlowProps {
  traces: ChunkTrace[];
  stages: TraceStage[];
  // Chunk key currently hovered/selected elsewhere; its line is brought forward.
  highlighted: string | null;
  onHighlight: (chunkKey: string | null) => void;
  // How many ranks to plot from each stage. Defaults to that stage's full pool.
  depth?: number;
  // Stages that ran but passed their input through unchanged. Their column is
  // labelled as a no-op, because the flat lines leading into it are an artefact
  // of the stage not running — not a ranking it endorsed.
  degradedStages?: TraceStage[];
}

// Used only where the box has no measurable height — a test environment with no
// layout, or a first paint before the observer has fired.
const FALLBACK_HEIGHT = 420;
const TOP = 22;
const BOTTOM = 8;
const LEFT = 8;
// Wider than LEFT: the last stage's label is right-aligned on the last column,
// so it needs clearance from the box edge — and from the scrollbar that appears
// there when a deep pool makes the chart taller than its box.
const RIGHT = 20;
const COLUMN_MIN = 90;

/**
 * A bump chart of rank movement: one line per chunk, one column per stage,
 * vertical position = rank.
 *
 * The trace table answers "what happened to this chunk"; this answers "what
 * happened to the *ranking*" — crossing lines are the whole point, because a
 * fusion or rerank stage that changes nothing draws parallel lines and a stage
 * that reorders aggressively draws a braid. That is visible at a glance and
 * invisible in a table of numbers.
 *
 * Rendered as SVG rather than canvas: a few hundred short polylines, and SVG
 * gets hit-testing and crisp text for free.
 */
const RankFlow: React.FC<RankFlowProps> = ({
  traces,
  stages,
  highlighted,
  onHighlight,
  depth,
  degradedStages = [],
}) => {
  // The chart takes the box it is given, in both directions. Sizing the SVG to
  // its viewBox instead would letterbox it — a 360px-wide braid marooned in the
  // middle of a 900px panel, which is what this used to do.
  const [containerRef, measured] = useElementSize<HTMLDivElement>();
  const heightBudget = measured.height || FALLBACK_HEIGHT;

  // Each stage owns its vertical scale. Retrieval may hold 50 candidates while
  // Final holds 10; plotting both against 50 crushes Final into the top fifth
  // and leaves most of its column blank. Stage-local depth makes every ordering
  // legible while the table below remains the source for exact rank deltas.
  const stageDepths = useMemo(() => {
    const result: Partial<Record<TraceStage, number>> = {};
    for (const stage of stages) {
      let deepest = 0;
      for (const trace of traces) {
        const entry = trace.entries[stage];
        if (entry && entry.rank + 1 > deepest) deepest = entry.rank + 1;
      }
      result[stage] = depth ? Math.min(deepest, depth) : deepest;
    }
    return result;
  }, [traces, stages, depth]);

  // Only chunks that appear within the visible depth of at least one stage.
  const plotted = useMemo(
    () =>
      traces.filter((trace) =>
        stages.some((stage) => {
          const entry = trace.entries[stage];
          return (
            entry !== undefined && entry.rank < (stageDepths[stage] ?? 0)
          );
        }),
      ),
    [traces, stages, stageDepths],
  );

  const height = heightBudget;
  const plotHeight = Math.max(1, height - TOP - BOTTOM);
  // Below the per-column minimum the labels collide, so a narrow panel scrolls
  // horizontally rather than compressing the stages into each other.
  const width = Math.max(measured.width, stages.length * COLUMN_MIN, 240);
  const columnX = (index: number) =>
    LEFT +
    (stages.length === 1
      ? 0
      : (index * (width - LEFT - RIGHT)) / (stages.length - 1));
  const rowY = (stage: TraceStage, rank: number) => {
    const stageDepth = stageDepths[stage] ?? 0;
    if (stageDepth <= 1) return TOP;
    return TOP + (rank / (stageDepth - 1)) * plotHeight;
  };

  if (stages.length < 2 || plotted.length === 0)
    return <div ref={containerRef} className="h-full" />;

  return (
    <div ref={containerRef} className="h-full overflow-x-auto overflow-y-hidden">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Rank movement across pipeline stages"
        onMouseLeave={() => onHighlight(null)}
      >
        {/* Stage columns: a faint guide plus its label. */}
        {stages.map((stage, index) => {
          const degraded = degradedStages.includes(stage);
          return (
            <g key={stage}>
              <line
                x1={columnX(index)}
                y1={TOP - 6}
                x2={columnX(index)}
                y2={height - BOTTOM}
                stroke={degraded ? "var(--color-warn)" : "var(--color-line)"}
                strokeWidth={1}
                strokeDasharray={degraded ? "3 3" : undefined}
              />
              <text
                x={columnX(index)}
                y={12}
                textAnchor={
                  index === 0
                    ? "start"
                    : index === stages.length - 1
                      ? "end"
                      : "middle"
                }
                className={cx(
                  "text-2xs",
                  degraded ? "fill-warn" : "fill-ink-dim",
                )}
              >
                {degraded
                  ? `${TRACE_STAGE_LABELS[stage]} (no-op)`
                  : TRACE_STAGE_LABELS[stage]}
              </text>
            </g>
          );
        })}

        {plotted.map((trace) => {
          // A chunk absent from a stage has no position there, so its line is
          // drawn as separate segments rather than leaping across the gap —
          // "dropped out and came back" must not look like a smooth move.
          const segments: { x: number; y: number }[][] = [];
          let current: { x: number; y: number }[] = [];
          stages.forEach((stage, index) => {
            const entry = trace.entries[stage];
            if (!entry || entry.rank >= (stageDepths[stage] ?? 0)) {
              if (current.length) segments.push(current);
              current = [];
              return;
            }
            current.push({
              x: columnX(index),
              y: rowY(stage, entry.rank),
            });
          });
          if (current.length) segments.push(current);

          const isHighlighted = highlighted === trace.chunkKey;
          const survived = trace.finalRank !== null;
          const stroke = survived
            ? "var(--color-accent)"
            : "var(--color-ink-muted)";
          const opacity = isHighlighted ? 1 : highlighted ? 0.12 : survived ? 0.5 : 0.22;

          return (
            <g
              key={trace.chunkKey}
              onMouseEnter={() => onHighlight(trace.chunkKey)}
              className="cursor-pointer"
            >
              {segments.map((segment, i) => (
                <polyline
                  key={i}
                  points={segment.map((p) => `${p.x},${p.y}`).join(" ")}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={isHighlighted ? 2 : 1}
                  strokeOpacity={opacity}
                  strokeLinecap="round"
                />
              ))}
              {segments.flat().map((point, i) => (
                <circle
                  key={i}
                  cx={point.x}
                  cy={point.y}
                  r={isHighlighted ? 3 : 2}
                  fill={stroke}
                  fillOpacity={opacity}
                />
              ))}
              {/* Invisible fat line to make thin polylines easy to hover. */}
              {segments.map((segment, i) => (
                <polyline
                  key={`hit-${i}`}
                  points={segment.map((p) => `${p.x},${p.y}`).join(" ")}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={10}
                />
              ))}
              <title>
                {`#${trace.finalRank !== null ? trace.finalRank + 1 : "—"} ${
                  trace.chunkText.slice(0, 120) || trace.chunkId || ""
                }`}
              </title>
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export default RankFlow;
