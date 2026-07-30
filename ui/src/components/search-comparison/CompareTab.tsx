import { useMemo, useState } from "react";
import { FlaskConical, X } from "lucide-react";
import { SearchDetail, SearchSummary } from "../../api/searches";
import { useSearchDetails } from "../../hooks/useSavedSearches";
import { SearchSelection } from "../../hooks/useSearchSelection";
import {
  Button,
  Checkbox,
  EmptyState,
  ErrorBanner,
  LoadingState,
  Pagination,
  Panel,
  PanelBody,
  PanelHeader,
  SearchInput,
  SkeletonRows,
  Tabs,
  Toolbar,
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
  // One server page of the history. The selection is not confined to it — see
  // `byId`.
  summaries: SearchSummary[];
  byId: Record<string, SearchSummary>;
  summariesLoading: boolean;
  // Server-side paging, filtering and sorting, owned by `useSavedSearches` and
  // shared with the History tab: both tabs list the same collection, so a page
  // or filter chosen in one is still the answer in the other.
  total: number;
  query: string;
  onQueryChange: (next: string) => void;
  limit: number;
  onLimitChange: (next: number) => void;
  offset: number;
  onOffsetChange: (next: number) => void;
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
  byId,
  summariesLoading,
  total,
  query,
  onQueryChange,
  limit,
  onLimitChange,
  offset,
  onOffsetChange,
  selection,
  view,
  onViewChange,
}) => {
  const {
    selectedIds,
    setSelectedIds,
    allowDifferentInputs,
    setAllowDifferentInputs,
    clear,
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

  // Nothing has ever been saved — as opposed to a filter that matched nothing.
  // Only the former justifies replacing the whole panel with an invitation to
  // go run a search; the latter must keep the filter box reachable.
  const noHistory =
    total === 0 && query.trim() === "" && !summariesLoading;

  return (
    <div className="flex flex-col gap-3">
      {error && <ErrorBanner message={error} />}

      <Panel>
        <PanelHeader
          title="Experiments"
          description={
            selectedIds.length > 0
              ? `${selectedIds.length} selected of ${total} saved search run${total === 1 ? "" : "s"}`
              : total > 0
                ? `${total} saved search run${total === 1 ? "" : "s"}`
                : undefined
          }
          actions={
            // Selected runs can sit on a page the picker is not showing, so
            // clearing has to be reachable from the panel rather than only by
            // unticking the rows.
            selectedIds.length > 0 ? (
              <Button
                size="sm"
                variant="ghost"
                icon={<X size={12} />}
                onClick={clear}
              >
                Clear
              </Button>
            ) : undefined
          }
        />
        {noHistory ? (
          <EmptyState
            icon={<FlaskConical size={18} />}
            title="No saved searches yet"
            description="Run a search with “save results” enabled, then come back to compare the stored results side by side."
          />
        ) : (
          <>
            <Toolbar>
              <SearchInput
                value={query}
                onValueChange={onQueryChange}
                placeholder="Filter by query text…"
                className="min-w-64 flex-1"
              />
            </Toolbar>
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
              {summariesLoading && summaries.length === 0 ? (
                <SkeletonRows rows={4} />
              ) : summaries.length === 0 ? (
                <EmptyState
                  icon={<FlaskConical size={18} />}
                  title="No matching searches"
                  description="Try a different query filter."
                  size="inline"
                />
              ) : (
                <SearchPicker
                  searches={summaries}
                  byId={byId}
                  selectedIds={selectedIds}
                  onChange={setSelectedIds}
                  allowDifferentInputs={allowDifferentInputs}
                />
              )}
            </PanelBody>
            <Pagination
              total={total}
              limit={limit}
              offset={offset}
              onOffsetChange={onOffsetChange}
              onLimitChange={onLimitChange}
              itemLabel="search"
              loading={summariesLoading}
            />
          </>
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
                  <span className="text-xs font-medium text-ink-dim">
                    Pipeline stage
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {stages.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setStage(s)}
                        className={`rounded-md border px-2 py-0.5 text-xs transition-colors ${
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
