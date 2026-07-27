import { useMemo, useState } from "react";
import { FlaskConical } from "lucide-react";
import { SearchDetail, SearchSummary } from "../../api/searches";
import { useSearchDetails } from "../../hooks/useSavedSearches";
import { SearchSelection } from "../../hooks/useSearchSelection";
import {
  Checkbox,
  EmptyState,
  ErrorBanner,
  LoadingState,
  Panel,
  PanelBody,
  PanelHeader,
  SkeletonRows,
  Tabs,
} from "../ui";
import ComparisonTable from "./ComparisonTable";
import SearchPicker from "./SearchPicker";
import {
  ComparisonView,
  SearchStage,
  STAGE_LABELS,
  availableStages,
  flattenHits,
} from "./combine";

const VIEWS: { value: ComparisonView; label: string }[] = [
  { value: "chunks", label: "By chunk" },
  { value: "documents", label: "By document" },
  { value: "ranks", label: "By rank" },
];

interface CompareTabProps {
  summaries: SearchSummary[];
  summariesLoading: boolean;
  selection: SearchSelection;
  view: ComparisonView;
  onViewChange: (view: ComparisonView) => void;
}

/**
 * Compare the stored results of several saved searches side by side. Only
 * searches over the same dataset can be combined; by default they must also
 * share the same input text, unless "Allow different inputs" is enabled. The
 * picker enforces the active rule once the first search is selected.
 */
const CompareTab: React.FC<CompareTabProps> = ({
  summaries,
  summariesLoading,
  selection,
  view,
  onViewChange,
}) => {
  const {
    selectedIds,
    setSelectedIds,
    allowDifferentInputs,
    setAllowDifferentInputs,
  } = selection;
  const { details, loading: detailsLoading, error } =
    useSearchDetails(selectedIds);

  // Details in selection order — the index doubles as each search's color, so
  // it must match the picker's selection-order color assignment.
  const selectedDetails = useMemo(
    () =>
      selectedIds
        .map((id) => details[id])
        .filter((d): d is SearchDetail => d !== undefined),
    [selectedIds, details],
  );

  // Which pipeline stage to compare across the selected runs. Defaults to the
  // final results; falls back to it whenever the chosen stage is absent from
  // the current selection (e.g. fusion after deselecting the only hybrid run).
  const [stage, setStage] = useState<SearchStage>("final");
  const stages = useMemo(
    () => availableStages(selectedDetails),
    [selectedDetails],
  );
  const activeStage = stages.includes(stage) ? stage : "final";

  const hits = useMemo(
    () => flattenHits(selectedDetails, activeStage),
    [selectedDetails, activeStage],
  );
  const anchor = selectedDetails[0] ?? null;
  const distinctQueries = new Set(selectedDetails.map((d) => d.renderedText)).size;

  return (
    <div className="flex flex-col gap-3">
      {error && <ErrorBanner message={error} />}

      <Panel>
        <PanelHeader
          title="Experiments"
          description={
            summaries.length > 0
              ? `${summaries.length} saved search run${summaries.length === 1 ? "" : "s"}`
              : undefined
          }
        />
        {summariesLoading ? (
          <SkeletonRows rows={4} />
        ) : summaries.length === 0 ? (
          <EmptyState
            icon={<FlaskConical size={18} />}
            title="No saved searches yet"
            description="Run a search with “save results” enabled, then come back to compare the stored results side by side."
          />
        ) : (
          <PanelBody>
            <div className="mb-2">
              <Checkbox
                checked={allowDifferentInputs}
                onChange={(e) => setAllowDifferentInputs(e.target.checked)}
                label={
                  <>
                    Allow different inputs
                    <span className="ml-1 text-ink-muted">
                      — compare searches with different queries on the same
                      dataset
                    </span>
                  </>
                }
              />
            </div>
            <SearchPicker
              searches={summaries}
              selectedIds={selectedIds}
              onChange={setSelectedIds}
              allowDifferentInputs={allowDifferentInputs}
            />
          </PanelBody>
        )}
      </Panel>

      {selectedIds.length > 0 && (
        <Panel>
          <PanelHeader
            title="Combined results"
            description={
              anchor
                ? distinctQueries > 1
                  ? `${distinctQueries} queries on ${anchor.datasetName || "unknown dataset"}`
                  : `“${anchor.renderedText}” on ${anchor.datasetName || "unknown dataset"}`
                : undefined
            }
            actions={
              <Tabs
                tabs={VIEWS.map(({ value, label }) => ({
                  id: value,
                  label,
                }))}
                activeId={view}
                onChange={(id) => onViewChange(id as ComparisonView)}
                className="border-b-0"
              />
            }
          />
          {detailsLoading && selectedDetails.length < selectedIds.length ? (
            <LoadingState label="Loading results…" />
          ) : (
            <>
              {stages.length > 1 && (
                <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
                  <span className="text-[11px] font-medium text-ink-dim">
                    Pipeline stage
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {stages.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setStage(s)}
                        className={`rounded-md border px-2 py-0.5 text-[11px] transition-colors ${
                          activeStage === s
                            ? "border-accent bg-accent-active text-ink"
                            : "border-line text-ink-muted hover:text-ink"
                        }`}
                      >
                        {STAGE_LABELS[s]}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <PanelBody padding="none">
                <ComparisonTable hits={hits} view={view} />
              </PanelBody>
            </>
          )}
        </Panel>
      )}
    </div>
  );
};

export default CompareTab;
