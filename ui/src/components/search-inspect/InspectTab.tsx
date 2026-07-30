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
import ScoreTracePanel from "./ScoreTracePanel";
import ScoreTraceTable from "./ScoreTraceTable";
import VectorSpacePanel from "./VectorSpacePanel";
import {
  TraceStage,
  activeStages,
  buildTraces,
  rerankError,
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
 * The two charts share the top section equally: rank movement on the left and
 * vector space on the right. The candidate chunks form a separate full-width
 * section below. All three views share a highlight.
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
  // A reranker that fell back left a stage whose ranking is a copy of the one
  // before it. Every view below has to say so, or the flat lines read as "the
  // cross-encoder agreed" instead of "the cross-encoder never answered".
  const rerankFailure = detail ? rerankError(detail) : null;
  const degradedStages = useMemo<TraceStage[]>(
    () => (rerankFailure ? ["rerank"] : []),
    [rerankFailure],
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
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-y-auto">
      {error && <ErrorBanner message={error} />}
      {detailError && <ErrorBanner message={detailError} />}

      {/* The picker is one row and stays one row: it is how the reader gets to
          the two panes, not something to be read alongside them. */}
      <Panel className="shrink-0">
        <PanelBody>
          <div className="flex flex-wrap items-center gap-3">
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
              <div className="flex flex-wrap items-center gap-1.5 pt-4">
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
          {/* One chart section, split by a vertical rule into equal halves.
              On narrow screens the same halves stack instead of becoming
              unreadably thin. */}
          <Panel className="shrink-0">
            <div className="grid min-w-0 grid-cols-1 divide-y divide-line lg:h-[38rem] lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:divide-x lg:divide-y-0">
              <div className="h-[34rem] min-w-0 lg:h-full">
                <ScoreTracePanel
                  detail={detail}
                  traces={traces}
                  stages={stages}
                  stageSummaries={summariesForStrip}
                  degradedStages={degradedStages}
                  rerankFailure={rerankFailure}
                  highlighted={highlighted}
                  onHighlight={setHighlighted}
                  embedded
                />
              </div>

              <div className="h-[34rem] min-w-0 lg:h-full">
                <VectorSpacePanel
                  detail={detail}
                  highlighted={highlighted}
                  onHighlight={setHighlighted}
                  embedded
                />
              </div>
            </div>
          </Panel>

          <Panel className="flex h-[30rem] shrink-0 flex-col">
            <PanelHeader
              title="Chunks"
              description="Every candidate with its score, rank and movement at each recorded stage."
            />
            <div className="min-h-0 flex-1">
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
                  degradedStages={degradedStages}
                />
              )}
            </div>
          </Panel>
        </>
      )}
    </div>
  );
};

export default InspectTab;
