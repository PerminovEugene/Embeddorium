import React, { useMemo } from "react";
import { DatasetSourceArtifact } from "../../api/datasetArtifacts";
import {
  OutcomeFilter,
  useDatasetArtifacts,
} from "../../hooks/useDatasetArtifacts";
import { useRefreshOn } from "../../hooks/usePolling";
import { humanizeKey } from "../../utils/helpers";
import {
  Badge,
  Button,
  CodeValue,
  Column,
  DataTable,
  EmptyState,
  Pagination,
  Panel,
  SearchInput,
  Select,
  Toolbar,
} from "../ui";
import DatasetArtifactOutcomeBadge from "./DatasetArtifactOutcomeBadge";

const OUTCOME_OPTIONS = [
  { value: "all", label: "All outcomes" },
  { value: "prepared", label: "Prepared" },
  { value: "filtered_out", label: "Filtered out" },
  { value: "skipped", label: "Skipped" },
  { value: "failed", label: "Failed" },
  { value: "in_progress", label: "In progress" },
];

/**
 * Preparation results for one dataset.
 *
 * Everything that decides *which* rows are shown — the page, the text filter,
 * the outcome filter and the sort — is handled by the server. A dataset can
 * hold tens of thousands of sources, so filtering a locally held page would
 * both miss matches and mis-state the counts.
 *
 * While the dataset is preparing, the page's poll timer drives `refreshToken`
 * and the table fills in as sources are resolved, instead of standing empty
 * until the reader thinks to hit Refresh.
 */
const DatasetPreparationResults: React.FC<{
  datasetId: string;
  refreshToken?: string | null;
}> = ({ datasetId, refreshToken = null }) => {
  const {
    items,
    total,
    loading,
    error,
    query,
    setQuery,
    sort,
    dir,
    toggleSort,
    limit,
    setLimit,
    offset,
    setOffset,
    reload,
    outcome,
    setOutcome,
    counts,
    sourceCount,
  } = useDatasetArtifacts(datasetId);

  const columns = useMemo<Column<DatasetSourceArtifact>[]>(
    () => [
      {
        key: "source",
        header: "File / URL",
        width: "28%",
        sortKey: "url",
        render: (item) => (
          <CodeValue value={item.sourceUrl} copyable className="max-w-md" />
        ),
      },
      {
        key: "outcome",
        header: "Outcome",
        width: "7.5rem",
        sortKey: "outcome",
        render: (item) => (
          <DatasetArtifactOutcomeBadge outcome={item.outcome} />
        ),
      },
      {
        key: "detail",
        header: "Detail",
        sortKey: "detail",
        // Falls back to the raw crawl status when the server recorded no
        // detail — humanized, since it is read as a sentence here, not as the
        // identifier it is in the database.
        render: (item) => item.detail ?? humanizeKey(item.status),
      },
      {
        key: "raw",
        header: "Raw artifact",
        render: (item) => (
          <CodeValue
            value={item.rawArtifact?.resolvedPath}
            truncate
            copyable
            className="max-w-64"
          />
        ),
      },
      {
        key: "parsed",
        header: "Parsed artifact",
        render: (item) => (
          <CodeValue
            value={item.parsedArtifact?.resolvedPath}
            truncate
            copyable
            className="max-w-64"
          />
        ),
      },
    ],
    [],
  );

  // Silent, so the current page and its filters stay on screen while the
  // refreshed rows land — the reader did not ask for this fetch.
  useRefreshOn(refreshToken, () => reload({ silent: true }));

  const filtering = Boolean(query.trim()) || outcome !== "all";

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="neutral">{sourceCount} sources</Badge>
        <Badge tone="ok">{counts.prepared} prepared</Badge>
        <Badge tone="warn">{counts.filtered_out} filtered out</Badge>
        {(counts.skipped > 0 || counts.failed > 0) && (
          <Badge tone={counts.failed > 0 ? "danger" : "neutral"}>
            {counts.skipped + counts.failed} skipped / failed
          </Badge>
        )}
      </div>

      <Panel className="min-h-0">
        <Toolbar>
          <SearchInput
            value={query}
            onValueChange={setQuery}
            placeholder="Filter by file, URL, detail or artifact path…"
            className="min-w-64 flex-1"
          />
          <Select
            aria-label="Filter preparation outcomes"
            value={outcome}
            onChange={(event) =>
              setOutcome(event.target.value as OutcomeFilter)
            }
            options={OUTCOME_OPTIONS}
            className="w-36"
          />
          {/* Wrapped: the click event must not reach `reload`'s options. */}
          <Button size="sm" onClick={() => reload()} loading={loading}>
            Refresh
          </Button>
        </Toolbar>
        <DataTable
          columns={columns}
          rows={items}
          getRowKey={(item) => item.id}
          loading={loading}
          error={error}
          onRetry={reload}
          sortKey={sort}
          sortDir={dir}
          onSortChange={toggleSort}
          empty={
            <EmptyState
              size="inline"
              title={filtering ? "No matches" : "No preparation results"}
              description={
                filtering
                  ? "Change the filters to show more sources."
                  : "Prepare this dataset to see which sources were accepted or filtered out."
              }
            />
          }
          footer={
            <Pagination
              total={total}
              limit={limit}
              offset={offset}
              onOffsetChange={setOffset}
              onLimitChange={setLimit}
              itemLabel="source"
              loading={loading}
            />
          }
        />
      </Panel>
    </div>
  );
};

export default DatasetPreparationResults;
