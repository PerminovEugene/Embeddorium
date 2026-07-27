import React, { useEffect, useMemo, useState } from "react";
import { FlaskConical } from "lucide-react";
import { SearchDetail, SearchSummary } from "../../api/searches";
import { useSearchDetails } from "../../hooks/useSavedSearches";
import { searchLabel } from "../search-comparison/combine";
import {
  Badge,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingState,
  Panel,
  PanelBody,
  PanelHeader,
  Select,
  SkeletonRows,
} from "../ui";
import RankFlow from "./RankFlow";
import ScoreTraceTable from "./ScoreTraceTable";
import StagePipelineStrip from "./StagePipelineStrip";
import VectorSpacePanel from "./VectorSpacePanel";
import {
  activeStages,
  buildTraces,
  hasStageSnapshot,
  stageSummaries,
} from "./trace";

interface InspectTabProps {
  summaries: SearchSummary[];
  summariesLoading: boolean;
  error: string | null;
  // The search to inspect, held in the URL so a view is linkable.
  searchId: string | null;
  onSelect: (searchId: string | null) => void;
}

/**
 * Inspect one search execution in depth.
 *
 * This is the counterpart to Compare, which puts several searches side by side
 * at one stage. Here it is the opposite pivot: a single execution seen through
 * every stage it passed, plus the geometry its retrieval actually happened in.
 * Both panels share a highlight, so hovering a row in the trace lights up the
 * same chunk in the plot and vice versa — that link is what turns two views
 * into one explanation.
 */
const InspectTab: React.FC<InspectTabProps> = ({
  summaries,
  summariesLoading,
  error,
  searchId,
  onSelect,
}) => {
  // The chunk currently under the pointer in either panel.
  const [highlighted, setHighlighted] = useState<string | null>(null);

  // Default to the most recent search so the tab is never an empty picker.
  useEffect(() => {
    if (!searchId && summaries.length > 0) onSelect(summaries[0].id);
  }, [searchId, summaries, onSelect]);

  const ids = useMemo(() => (searchId ? [searchId] : []), [searchId]);
  const { details, loading, error: detailError } = useSearchDetails(ids);
  const detail: SearchDetail | undefined = searchId
    ? details[searchId]
    : undefined;

  const traces = useMemo(() => (detail ? buildTraces(detail) : []), [detail]);
  const stages = useMemo(() => (detail ? activeStages(detail) : []), [detail]);
  const summariesForStrip = useMemo(
    () => (detail ? stageSummaries(detail) : []),
    [detail],
  );

  const returned = traces.filter((t) => t.finalRank !== null).length;
  const dropped = traces.length - returned;

  if (summariesLoading) {
    return (
      <Panel>
        <SkeletonRows rows={5} />
      </Panel>
    );
  }

  if (summaries.length === 0) {
    return (
      <Panel>
        <EmptyState
          icon={<FlaskConical size={18} />}
          title="No saved searches to inspect"
          description="Run a search with “save results” enabled, then come back to trace how its ranking was built."
        />
      </Panel>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {error && <ErrorBanner message={error} />}
      {detailError && <ErrorBanner message={detailError} />}

      <Panel>
        <PanelHeader
          title="Search execution"
          description="Pick one saved search to trace end to end."
        />
        <PanelBody>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Search" className="w-full max-w-xl">
              <Select
                value={searchId ?? ""}
                placeholder="Select a search…"
                options={summaries.map((s) => ({
                  value: s.id,
                  label: `${searchLabel(s)} — “${s.renderedText}”`,
                }))}
                onChange={(e) => onSelect(e.target.value || null)}
              />
            </Field>
            {detail && (
              <div className="flex flex-wrap items-center gap-1.5 pb-1">
                <Badge tone="accent">{detail.searchMethod || "search"}</Badge>
                <Badge>{detail.datasetName || "unknown dataset"}</Badge>
                <Badge mono>{returned} returned</Badge>
                {dropped > 0 && (
                  <Badge
                    tone="neutral"
                    mono
                    title="Candidates a retriever produced that the pipeline did not return"
                  >
                    {dropped} dropped
                  </Badge>
                )}
              </div>
            )}
          </div>
        </PanelBody>
      </Panel>

      {loading && !detail ? (
        <Panel>
          <LoadingState label="Loading search…" />
        </Panel>
      ) : !detail ? null : (
        <>
          <Panel>
            <PanelHeader
              title="Score trace"
              description={
                hasStageSnapshot(detail)
                  ? "Every candidate, and what each stage scored and ranked it. Scores are not comparable between stages — each column is its own scale."
                  : "This search was saved before per-stage snapshots existed, so only its final results are recorded."
              }
            />
            <PanelBody>
              <StagePipelineStrip summaries={summariesForStrip} />
            </PanelBody>

            {hasStageSnapshot(detail) && (
              <div className="border-t border-line px-3 py-2">
                <RankFlow
                  traces={traces}
                  stages={stages}
                  highlighted={highlighted}
                  onHighlight={setHighlighted}
                />
              </div>
            )}

            <div className="border-t border-line">
              {traces.length === 0 ? (
                <EmptyState
                  title="This search returned nothing"
                  description="No candidate reached any stage of the pipeline."
                />
              ) : (
                <ScoreTraceTable
                  traces={traces}
                  stages={stages}
                  highlighted={highlighted}
                  onHighlight={setHighlighted}
                />
              )}
            </div>
          </Panel>

          <VectorSpacePanel
            detail={detail}
            highlighted={highlighted}
            onHighlight={setHighlighted}
          />
        </>
      )}
    </div>
  );
};

export default InspectTab;
