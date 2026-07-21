import { useMemo } from "react";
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
import { ComparisonView, flattenHits } from "./combine";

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

  const hits = useMemo(() => flattenHits(selectedDetails), [selectedDetails]);
  const anchor = selectedDetails[0] ?? null;
  const distinctQueries = new Set(selectedDetails.map((d) => d.inputText)).size;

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
                  : `“${anchor.inputText}” on ${anchor.datasetName || "unknown dataset"}`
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
            <PanelBody padding="none">
              <ComparisonTable hits={hits} view={view} />
            </PanelBody>
          )}
        </Panel>
      )}
    </div>
  );
};

export default CompareTab;
