import React, { useMemo } from "react";
import { ChunkTrace, TraceStage, TRACE_STAGE_LABELS } from "./trace";

interface RankFlowProps {
  traces: ChunkTrace[];
  stages: TraceStage[];
  // Chunk key currently hovered/selected elsewhere; its line is brought forward.
  highlighted: string | null;
  onHighlight: (chunkKey: string | null) => void;
  // How many ranks to plot. Beyond ~20 the lines stop being separable.
  depth?: number;
}

const ROW_HEIGHT = 15;
const TOP = 22;
const LEFT = 8;
const RIGHT = 8;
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
  depth = 20,
}) => {
  // Only chunks that appear within the plotted depth somewhere — a candidate
  // sitting at rank 400 in one retriever adds a line that never enters view.
  const plotted = useMemo(
    () =>
      traces.filter((trace) =>
        stages.some((stage) => {
          const entry = trace.entries[stage];
          return entry !== undefined && entry.rank < depth;
        }),
      ),
    [traces, stages, depth],
  );

  const height = TOP + depth * ROW_HEIGHT + 8;
  const width = Math.max(stages.length * COLUMN_MIN, 240);
  const columnX = (index: number) =>
    LEFT +
    (stages.length === 1
      ? 0
      : (index * (width - LEFT - RIGHT)) / (stages.length - 1));
  const rowY = (rank: number) => TOP + rank * ROW_HEIGHT + ROW_HEIGHT / 2;

  if (stages.length < 2 || plotted.length === 0) return null;

  return (
    <div className="overflow-x-auto">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Rank movement across pipeline stages"
        className="min-w-full"
        onMouseLeave={() => onHighlight(null)}
      >
        {/* Stage columns: a faint guide plus its label. */}
        {stages.map((stage, index) => (
          <g key={stage}>
            <line
              x1={columnX(index)}
              y1={TOP - 6}
              x2={columnX(index)}
              y2={height - 6}
              stroke="var(--color-line)"
              strokeWidth={1}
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
              className="fill-ink-dim text-[10px]"
            >
              {TRACE_STAGE_LABELS[stage]}
            </text>
          </g>
        ))}

        {plotted.map((trace) => {
          // A chunk absent from a stage has no position there, so its line is
          // drawn as separate segments rather than leaping across the gap —
          // "dropped out and came back" must not look like a smooth move.
          const segments: { x: number; y: number }[][] = [];
          let current: { x: number; y: number }[] = [];
          stages.forEach((stage, index) => {
            const entry = trace.entries[stage];
            if (!entry || entry.rank >= depth) {
              if (current.length) segments.push(current);
              current = [];
              return;
            }
            current.push({ x: columnX(index), y: rowY(entry.rank) });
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
