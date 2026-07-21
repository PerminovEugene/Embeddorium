import { useMemo, useState } from "react";
import { History, GitCompare } from "lucide-react";
import { SearchSummary } from "../../api/searches";
import { useSearchDetails } from "../../hooks/useSavedSearches";
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorBanner,
  LoadingState,
  Panel,
  PanelBody,
  PanelHeader,
} from "../ui";
import type { Column } from "../ui";
import ComparisonTable from "./ComparisonTable";
import { flattenHits } from "./combine";

// Format an ISO datetime string for display; returns "—" for null/undefined.
function formatDateTime(dt: string | null | undefined): string {
  if (!dt) return "—";
  return new Date(dt).toLocaleString();
}

const COLUMNS: Column<SearchSummary>[] = [
  {
    key: "run",
    header: "Run",
    width: "14rem",
    sortValue: (s) => s.runName || s.pipelineId,
    render: (s) => (
      <span
        className="block truncate font-medium text-ink"
        title={s.runName || s.pipelineId}
      >
        {s.runName || s.pipelineId.slice(0, 8)}
      </span>
    ),
  },
  {
    key: "dataset",
    header: "Dataset",
    width: "10rem",
    sortValue: (s) => s.datasetName,
    render: (s) => (
      <span className="block truncate" title={s.datasetName}>
        {s.datasetName || "—"}
      </span>
    ),
  },
  {
    key: "query",
    header: "Query",
    sortValue: (s) => s.inputText,
    render: (s) => (
      <span className="block truncate text-ink" title={s.inputText}>
        {s.inputText || "—"}
      </span>
    ),
  },
  {
    key: "method",
    header: "Method",
    secondary: true,
    sortValue: (s) => s.searchMethod,
    render: (s) => <Badge mono>{s.searchMethod}</Badge>,
  },
  {
    key: "topK",
    header: "Top K",
    align: "right",
    secondary: true,
    sortValue: (s) => s.topK,
    render: (s) => s.topK ?? "—",
  },
  {
    key: "results",
    header: "Results",
    align: "right",
    sortValue: (s) => s.resultCount,
    render: (s) => s.resultCount,
  },
  {
    key: "launched",
    header: "Launched",
    align: "right",
    sortValue: (s) => s.createdAt,
    render: (s) => (
      <span className="whitespace-nowrap">{formatDateTime(s.createdAt)}</span>
    ),
  },
];

interface HistoryTabProps {
  summaries: SearchSummary[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  // Queues a search for comparison and switches to the Compare tab.
  onCompare: (id: string) => void;
}

/**
 * Every saved search launch, newest first. Selecting a row loads that
 * search's stored results; from there it can be queued into the Compare tab.
 */
const HistoryTab: React.FC<HistoryTabProps> = ({
  summaries,
  loading,
  error,
  onRetry,
  onCompare,
}) => {
  const [activeId, setActiveId] = useState<string | null>(null);
  // Stable identity so the details effect only re-runs when the row changes.
  const activeIds = useMemo(() => (activeId ? [activeId] : []), [activeId]);
  const {
    details,
    loading: detailLoading,
    error: detailError,
  } = useSearchDetails(activeIds);

  const active = summaries.find((s) => s.id === activeId) ?? null;
  const detail = activeId ? details[activeId] : undefined;
  const hits = useMemo(() => (detail ? flattenHits([detail]) : []), [detail]);

  return (
    <div className="flex flex-col gap-3">
      {detailError && <ErrorBanner message={detailError} />}

      <Panel>
        <PanelHeader
          title="Search history"
          description={
            summaries.length > 0
              ? `${summaries.length} saved search run${summaries.length === 1 ? "" : "s"}`
              : undefined
          }
        />
        <PanelBody padding="none">
          <DataTable
            columns={COLUMNS}
            rows={summaries}
            getRowKey={(s) => s.id}
            loading={loading}
            error={error}
            onRetry={onRetry}
            onRowClick={(s) => setActiveId(s.id === activeId ? null : s.id)}
            selectedKey={activeId}
            initialSortKey="launched"
            initialSortDir="desc"
            empty={
              <EmptyState
                icon={<History size={18} />}
                title="No saved searches yet"
                description="Runs from the Search tab appear here when “save results” is enabled."
              />
            }
          />
        </PanelBody>
      </Panel>

      {active && (
        <Panel>
          <PanelHeader
            title={`“${active.inputText}”`}
            description={`${active.runName || active.pipelineId.slice(0, 8)} · ${
              active.datasetName || "unknown dataset"
            } · ${formatDateTime(active.createdAt)}`}
            actions={
              <Button
                icon={<GitCompare size={12} />}
                onClick={() => onCompare(active.id)}
              >
                Compare
              </Button>
            }
          />
          {detailLoading && !detail ? (
            <LoadingState label="Loading results…" />
          ) : (
            <PanelBody padding="none">
              <ComparisonTable hits={hits} view="chunks" />
            </PanelBody>
          )}
        </Panel>
      )}
    </div>
  );
};

export default HistoryTab;
