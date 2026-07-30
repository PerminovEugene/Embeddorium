import React, { useState } from "react";
import { SearchDetail } from "../../api/searches";
import {
  EmptyState,
  ExpandRegion,
  ExpandToggle,
  Panel,
  PanelHeader,
  WarningBanner,
  cx,
} from "../ui";
import RankFlow from "./RankFlow";
import StagePipelineStrip from "./StagePipelineStrip";
import {
  ChunkTrace,
  StageSummary,
  TraceStage,
  hasStageSnapshot,
} from "./trace";

interface ScoreTracePanelProps {
  detail: SearchDetail;
  traces: ChunkTrace[];
  stages: TraceStage[];
  stageSummaries: StageSummary[];
  degradedStages: TraceStage[];
  // The reason reranking produced nothing, when it did not run.
  rerankFailure: string | null;
  highlighted: string | null;
  onHighlight: (chunkKey: string | null) => void;
  // Removes the panel chrome when this view is one half of a shared section.
  embedded?: boolean;
}

/**
 * How candidate chunks moved between retrieval, fusion and reranking stages.
 *
 * The detailed per-chunk scores live in the separate Chunks section below. This
 * panel stays chart-only so it can share the top section evenly with vector
 * space instead of letting a long candidate table dictate their layout.
 */
const ScoreTracePanel: React.FC<ScoreTracePanelProps> = ({
  detail,
  traces,
  stages,
  stageSummaries,
  degradedStages,
  rerankFailure,
  highlighted,
  onHighlight,
  embedded = false,
}) => {
  const [expanded, setExpanded] = useState(false);
  const snapshot = hasStageSnapshot(detail);
  // One stage is not a flow — there is no movement to draw between columns.
  const showFlow = snapshot && stages.length > 1 && traces.length > 0;

  return (
    <ExpandRegion
      expanded={expanded}
      onCollapse={() => setExpanded(false)}
      label="Score trace, full screen"
    >
      <Panel
        flush={embedded && !expanded}
        className={cx(
          "flex min-h-0 flex-col",
          expanded
            ? "h-full"
            : embedded
              ? "h-full border-0"
              : "h-[34rem]",
        )}
      >
        <PanelHeader
          title="Rank movement"
          description={
            snapshot
              ? "How every candidate moved through retrieval, fusion and reranking."
              : "Saved before per-stage snapshots existed, so rank movement is unavailable."
          }
          actions={
            <ExpandToggle
              expanded={expanded}
              onToggle={() => setExpanded((prev) => !prev)}
            />
          }
        />

        <div className="shrink-0 border-b border-line px-3 py-2">
          {rerankFailure && (
            <div className="mb-2">
              <WarningBanner
                title="Reranking did not run — this ranking was not reranked"
                message={`${rerankFailure} The rerank stage returned the previous stage's ordering unchanged, so its column below is a copy, not a decision.`}
              />
            </div>
          )}
          <StagePipelineStrip summaries={stageSummaries} />
        </div>

        <div className="min-h-0 flex-1 px-3 py-2">
          {showFlow ? (
            <RankFlow
              traces={traces}
              stages={stages}
              highlighted={highlighted}
              onHighlight={onHighlight}
              degradedStages={degradedStages}
            />
          ) : (
            <EmptyState
              title={
                traces.length === 0
                  ? "This search returned nothing"
                  : "Rank movement unavailable"
              }
              description={
                traces.length === 0
                  ? "No candidate reached any stage of the pipeline."
                  : snapshot
                    ? "This search has only one recorded ranking stage."
                    : "This saved search has no per-stage ranking snapshots."
              }
            />
          )}
        </div>
      </Panel>
    </ExpandRegion>
  );
};

export default ScoreTracePanel;
