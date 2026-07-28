import { useMemo, useState } from "react";
import { History, GitCompare, Microscope, Trash2, X } from "lucide-react";
import { SearchSummary, deleteSearch, deleteSearches } from "../../api/searches";
import { useSearchDetails } from "../../hooks/useSavedSearches";
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorBanner,
  IconButton,
  LoadingState,
  Pagination,
  Panel,
  PanelBody,
  PanelHeader,
  SearchInput,
  Toolbar,
} from "../ui";
import type { Column } from "../ui";
import ComparisonTable from "./ComparisonTable";
import { flattenHits } from "./combine";

// Format an ISO datetime string for display; returns "—" for null/undefined.
function formatDateTime(dt: string | null | undefined): string {
  if (!dt) return "—";
  return new Date(dt).toLocaleString();
}

// Only `query` and `launched` carry a `sortKey`: the other columns are derived
// from a joined run or from the stored search config, neither of which the
// /searches endpoint can order by. A header that sorted only the current page
// would claim to sort the whole history.
const COLUMNS: Column<SearchSummary>[] = [
  {
    key: "run",
    header: "Run",
    width: "14rem",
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
    render: (s) => (
      <span className="block truncate" title={s.datasetName}>
        {s.datasetName || "—"}
      </span>
    ),
  },
  {
    key: "query",
    header: "Query",
    sortKey: "text",
    render: (s) => (
      <span className="block truncate text-ink" title={s.renderedText}>
        {s.renderedText || "—"}
      </span>
    ),
  },
  {
    key: "method",
    header: "Method",
    secondary: true,
    render: (s) => <Badge mono>{s.searchMethod}</Badge>,
  },
  {
    key: "topK",
    header: "Top K",
    align: "right",
    secondary: true,
    render: (s) => s.topK ?? "—",
  },
  {
    key: "results",
    header: "Results",
    align: "right",
    render: (s) => s.resultCount,
  },
  {
    key: "launched",
    header: "Launched",
    align: "right",
    sortKey: "createdAt",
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
  // Server-side paging, filtering and sorting, owned by `useSavedSearches`.
  total: number;
  query: string;
  onQueryChange: (next: string) => void;
  sortKey: string | null;
  sortDir: "asc" | "desc";
  onSortChange: (key: string) => void;
  limit: number;
  onLimitChange: (next: number) => void;
  offset: number;
  onOffsetChange: (next: number) => void;
  // Queues a search for comparison and switches to the Compare tab.
  onCompare: (id: string) => void;
  // Open this run in the Inspect tab: one search, traced stage by stage.
  onInspect: (id: string) => void;
}

/**
 * Every saved search launch, newest first. Clicking a row selects it;
 * Shift-click selects a range and the header checkbox selects all, feeding a
 * batch delete. A single selection also previews that search's stored results,
 * which can then be queued into the Compare tab.
 */
const HistoryTab: React.FC<HistoryTabProps> = ({
  summaries,
  loading,
  error,
  onRetry,
  onCompare,
  onInspect,
  total,
  query,
  onQueryChange,
  sortKey,
  sortDir,
  onSortChange,
  limit,
  onLimitChange,
  offset,
  onOffsetChange,
}) => {
  // The search queued for deletion, awaiting confirmation.
  const [pendingDelete, setPendingDelete] = useState<SearchSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // Rows ticked for batch actions, and the state of a pending batch delete.
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [bulkConfirmOpen, setBulkConfirmOpen] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);

  // Selecting a single row previews its results; a multi-row selection is a
  // batch operation, so the detail panel steps aside for the bulk actions.
  const activeId = selectedKeys.size === 1 ? [...selectedKeys][0] : null;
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

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await deleteSearch(pendingDelete.id);
      // Drop the row from the selection so the list refreshes cleanly and, if it
      // was the previewed single selection, its detail panel closes with it.
      setSelectedKeys((prev) => {
        if (!prev.has(pendingDelete.id)) return prev;
        const next = new Set(prev);
        next.delete(pendingDelete.id);
        return next;
      });
      setPendingDelete(null);
      onRetry();
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Failed to delete search",
      );
    } finally {
      setDeleting(false);
    }
  };

  const confirmBulkDelete = async () => {
    const ids = [...selectedKeys];
    if (ids.length === 0) return;
    setBulkDeleting(true);
    setBulkError(null);
    try {
      await deleteSearches(ids);
      // Clearing the selection also closes the detail panel (which only shows
      // for a single selection); then refresh the page-owned list.
      setSelectedKeys(new Set());
      setBulkConfirmOpen(false);
      onRetry();
    } catch (err) {
      setBulkError(
        err instanceof Error ? err.message : "Failed to delete searches",
      );
    } finally {
      setBulkDeleting(false);
    }
  };

  const selectedCount = selectedKeys.size;

  // Built with a delete action appended; the render closes over the local
  // delete handler, so the column list lives inside the component.
  const columns: Column<SearchSummary>[] = [
    ...COLUMNS,
    {
      key: "actions",
      header: "",
      width: "3rem",
      align: "right",
      render: (s) => (
        <IconButton
          label="Delete search"
          variant="danger"
          size="sm"
          icon={<Trash2 size={12} />}
          onClick={(e) => {
            // Stop the row's own click from toggling selection.
            e.stopPropagation();
            setDeleteError(null);
            setPendingDelete(s);
          }}
        />
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-3">
      {detailError && <ErrorBanner message={detailError} />}

      <Panel>
        <PanelHeader
          title="Search history"
          description={
            selectedCount > 0
              ? `${selectedCount} selected`
              : total > 0
                ? `${total} saved search run${total === 1 ? "" : "s"}`
                : undefined
          }
          actions={
            selectedCount > 0 ? (
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<X size={12} />}
                  onClick={() => setSelectedKeys(new Set())}
                >
                  Clear
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  icon={<Trash2 size={12} />}
                  onClick={() => {
                    setBulkError(null);
                    setBulkConfirmOpen(true);
                  }}
                >
                  Delete {selectedCount}
                </Button>
              </div>
            ) : undefined
          }
        />
        <Toolbar>
          <SearchInput
            value={query}
            onValueChange={onQueryChange}
            placeholder="Filter by query text…"
            className="min-w-64 flex-1"
          />
        </Toolbar>
        <PanelBody padding="none">
          <DataTable
            columns={columns}
            rows={summaries}
            getRowKey={(s) => s.id}
            loading={loading}
            error={error}
            onRetry={onRetry}
            selectedKey={activeId}
            selectedKeys={selectedKeys}
            onSelectedKeysChange={setSelectedKeys}
            sortKey={sortKey}
            sortDir={sortDir}
            onSortChange={onSortChange}
            empty={
              <EmptyState
                icon={<History size={18} />}
                title={
                  query.trim() ? "No matching searches" : "No saved searches yet"
                }
                description={
                  query.trim()
                    ? "Try a different query filter."
                    : "Runs from the Search tab appear here when “save results” is enabled."
                }
              />
            }
            footer={
              <Pagination
                total={total}
                limit={limit}
                offset={offset}
                onOffsetChange={onOffsetChange}
                onLimitChange={onLimitChange}
                itemLabel="search"
                loading={loading}
              />
            }
          />
        </PanelBody>
      </Panel>

      {active && (
        <Panel>
          <PanelHeader
            title={`“${active.renderedText}”`}
            description={`${active.runName || active.pipelineId.slice(0, 8)} · ${
              active.datasetName || "unknown dataset"
            } · ${formatDateTime(active.createdAt)}`}
            actions={
              <div className="flex items-center gap-1.5">
                {/* Inspect leads: on a single selected run it is the more
                    informative next step, since Compare needs a second run to
                    say anything at all. */}
                <Button
                  variant="primary"
                  icon={<Microscope size={12} />}
                  onClick={() => onInspect(active.id)}
                >
                  Inspect
                </Button>
                <Button
                  icon={<GitCompare size={12} />}
                  onClick={() => onCompare(active.id)}
                >
                  Compare
                </Button>
              </div>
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

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete search"
        message={
          pendingDelete ? (
            <>
              Delete the saved search for{" "}
              <span className="text-ink">“{pendingDelete.renderedText}”</span>? Its
              stored results are removed; the reusable query is kept.
            </>
          ) : (
            ""
          )
        }
        confirmLabel="Delete"
        busy={deleting}
        error={deleteError}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />

      <ConfirmDialog
        open={bulkConfirmOpen}
        title="Delete searches"
        message={
          <>
            Delete{" "}
            <span className="text-ink">
              {selectedCount} saved search{selectedCount === 1 ? "" : "es"}
            </span>
            ? Their stored results are removed; the reusable queries are kept.
          </>
        }
        confirmLabel={`Delete ${selectedCount}`}
        busy={bulkDeleting}
        error={bulkError}
        onConfirm={confirmBulkDelete}
        onCancel={() => setBulkConfirmOpen(false)}
      />
    </div>
  );
};

export default HistoryTab;
