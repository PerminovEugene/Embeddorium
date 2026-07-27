import React, { useMemo, useState } from "react";
import {
  DatasetArtifactOutcome,
  DatasetSourceArtifact,
} from "../../api/datasetArtifacts";
import { useDatasetArtifacts } from "../../hooks/useDatasetArtifacts";
import {
  Badge,
  Button,
  CodeValue,
  Column,
  DataTable,
  EmptyState,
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

const DatasetPreparationResults: React.FC<{ datasetId: string }> = ({
  datasetId,
}) => {
  const { items, loading, error, reload } = useDatasetArtifacts(datasetId);
  const [query, setQuery] = useState("");
  const [outcome, setOutcome] = useState<DatasetArtifactOutcome | "all">("all");

  const counts = useMemo(
    () =>
      items.reduce(
        (result, item) => {
          result[item.outcome] += 1;
          return result;
        },
        {
          prepared: 0,
          filtered_out: 0,
          skipped: 0,
          failed: 0,
          in_progress: 0,
        } satisfies Record<DatasetArtifactOutcome, number>,
      ),
    [items],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (outcome !== "all" && item.outcome !== outcome) return false;
      if (!needle) return true;
      return [
        item.sourceUrl,
        item.finalUrl,
        item.detail,
        item.rawArtifact?.path,
        item.parsedArtifact?.path,
      ].some((value) => value?.toLowerCase().includes(needle));
    });
  }, [items, outcome, query]);

  const columns = useMemo<Column<DatasetSourceArtifact>[]>(
    () => [
      {
        key: "source",
        header: "File / URL",
        width: "28%",
        sortValue: (item) => item.sourceUrl,
        render: (item) => (
          <CodeValue value={item.sourceUrl} copyable className="max-w-md" />
        ),
      },
      {
        key: "outcome",
        header: "Outcome",
        width: "7.5rem",
        sortValue: (item) => item.outcome,
        render: (item) => (
          <DatasetArtifactOutcomeBadge outcome={item.outcome} />
        ),
      },
      {
        key: "detail",
        header: "Detail",
        sortValue: (item) => item.detail,
        render: (item) => item.detail ?? item.status.replace(/_/g, " "),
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

  return (
    <div className="flex min-h-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="neutral">{items.length} sources</Badge>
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
              setOutcome(
                event.target.value as DatasetArtifactOutcome | "all",
              )
            }
            options={OUTCOME_OPTIONS}
            className="w-36"
          />
          <Button size="sm" onClick={() => void reload()} loading={loading}>
            Refresh
          </Button>
        </Toolbar>
        <DataTable
          columns={columns}
          rows={visible}
          getRowKey={(item) => item.id}
          loading={loading}
          error={error}
          onRetry={() => void reload()}
          initialSortKey="source"
          empty={
            <EmptyState
              size="inline"
              title={items.length === 0 ? "No preparation results" : "No matches"}
              description={
                items.length === 0
                  ? "Prepare this dataset to see which sources were accepted or filtered out."
                  : "Change the filters to show more sources."
              }
            />
          }
        />
      </Panel>
    </div>
  );
};

export default DatasetPreparationResults;
