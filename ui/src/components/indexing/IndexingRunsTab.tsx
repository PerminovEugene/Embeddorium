import { useCallback, useEffect, useState } from "react";
import {
  fetchPipelineRun,
  fetchPipelineRunSummaries,
  fetchPipelineRunDocuments,
  PipelineRunDocument,
  PipelineRunSummary,
} from "../../api/pipelineRuns";
import { PageQuery } from "../../api/pagination";
import { usePagedResource } from "../../hooks/usePagedResource";
import StatusBadge from "../ingestion-pipelines/StatusBadge";
import { PipelineStatus } from "../ingestion-pipelines/types";
import {
  CodeValue,
  DataTable,
  EmptyState,
  ErrorBanner,
  KeyValueList,
  LoadingState,
  MetricCard,
  MetricGrid,
  Pagination,
  Panel,
  PanelBody,
  PanelHeader,
  SearchInput,
  Select,
  SelectOption,
  SkeletonRows,
  Toolbar,
} from "../ui";

// How often to re-fetch a running pipeline's data.
const POLL_INTERVAL_MS = 10_000;

// Statuses a run can still leave on its own. A launched run sits at "pending"
// until a worker picks it up, so polling must cover it too — waiting for
// "running" leaves the tab frozen on freshly launched runs.
const ACTIVE_STATUSES: PipelineStatus[] = ["pending", "running"];

function isActive(status: PipelineStatus | undefined): boolean {
  return status !== undefined && ACTIVE_STATUSES.includes(status);
}

// Format an ISO datetime string for display; returns "—" for null/undefined.
function formatDateTime(dt: string | null | undefined): string {
  if (!dt) return "—";
  return new Date(dt).toLocaleString();
}

// Total working time between two ISO datetimes (finished − launched), rendered
// as a compact "1h 2m 3s" string. Returns "—" if either bound is missing or the
// span is negative/invalid (e.g. a run that hasn't finished yet).
function formatDuration(
  start: string | null | undefined,
  end: string | null | undefined,
): string {
  if (!start || !end) return "—";
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const totalSeconds = Math.floor(ms / 1000);
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h}h`);
  if (m > 0) parts.push(`${m}m`);
  parts.push(`${s}s`);
  return parts.join(" ");
}

// Color-coded status pill for per-document indexing statuses (pending →
// chunking → chunked → embedding → embedded, plus failed). Handled separately
// from StatusBadge, but styled to match it.
function DocumentStatusBadge({ status }: { status: string }) {
  let pill: string;
  let dot: string;
  if (status === "embedded") {
    pill = "bg-ok/10 text-ok border-ok/30";
    dot = "bg-ok";
  } else if (status === "failed") {
    pill = "bg-danger/10 text-danger border-danger/30";
    dot = "bg-danger";
  } else if (status === "chunking" || status === "embedding") {
    pill = "bg-accent/10 text-accent border-accent/30";
    dot = "bg-accent/60";
  } else {
    pill = "bg-surface-raised text-ink-dim border-line";
    dot = "bg-ink-muted";
  }
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${pill}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden="true" />
      {status.replace(/_/g, " ")}
    </span>
  );
}

interface IndexingRunsTabProps {
  onCountChange: (count: number) => void;
  onPollingChange: (polling: boolean) => void;
}

const IndexingRunsTab = ({
  onCountChange,
  onPollingChange,
}: IndexingRunsTabProps) => {
  const [runs, setRuns] = useState<PipelineRunSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [runInfo, setRunInfo] = useState<PipelineRunSummary | null>(null);
  const [runsLoading, setRunsLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Bumped each time a poll cycle starts; used as a React key to restart the
  // countdown-bar CSS animation so the fill always tracks the next poll.
  const [pollCycle, setPollCycle] = useState(0);
  const selectedRunStatus = runInfo?.status;

  // Per-document progress is filtered, sorted and paged on the server: a run
  // can hold hundreds of thousands of documents, so "find the failed one" has
  // to be a query rather than a walk through every page.
  const fetchDocuments = useCallback(
    (query: PageQuery, signal: AbortSignal) =>
      fetchPipelineRunDocuments(selectedId ?? "", query, signal),
    [selectedId],
  );

  const docs = usePagedResource<PipelineRunDocument>({
    fetchPage: fetchDocuments,
    initialSort: "createdAt",
    initialDir: "asc",
    enabled: Boolean(selectedId),
    errorMessage: "Failed to load run documents",
  });

  const { reload: reloadDocs } = docs;

  // Load the runs list on mount; auto-select the newest (index 0 = newest
  // because the endpoint returns newest-first).
  useEffect(() => {
    let active = true;
    setRunsLoading(true);
    fetchPipelineRunSummaries()
      .then((data) => {
        if (!active) return;
        setRuns(data);
        if (data.length > 0) {
          setSelectedId(data[0].id);
        }
      })
      .catch((err) => {
        console.error("Failed to load pipeline runs:", err);
        if (active) setError("Failed to load pipeline runs");
      })
      .finally(() => {
        if (active) setRunsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // True while any run in the list can still change state on its own.
  const hasActiveRuns = runs.some((r) => isActive(r.status));

  // Re-fetch the runs list on the same interval while anything is pending or
  // running, so the selector's per-run status stops going stale the moment the
  // list is first loaded. Depends on the derived boolean (not `runs`) so a poll
  // result doesn't restart its own interval; stops once every run is terminal.
  useEffect(() => {
    if (!hasActiveRuns) return;
    let cancelled = false;
    const id = setInterval(() => {
      fetchPipelineRunSummaries()
        .then((data) => {
          if (!cancelled) setRuns(data);
        })
        .catch(() => {
          // Swallow poll errors — same rationale as the run-detail poll below.
        });
    }, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [hasActiveRuns]);

  // Fetch the selected run's info + current page of targets whenever the
  // selection or page offset changes.
  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    setLoading(true);
    setError(null);
    fetchPipelineRun(selectedId)
      .then((info) => {
        if (active) setRunInfo(info);
      })
      .catch((err) => {
        console.error("Failed to load run details:", err);
        if (active)
          setError(
            err instanceof Error ? err.message : "Failed to load run details",
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedId]);

  // Poll every 10 s while the selected run is pending or running. The effect
  // re-runs (clearing the previous interval) whenever status or offset changes,
  // so it always polls the current page and stops automatically once the run
  // reaches a terminal state. A `cancelled` flag guards against setState
  // calls from in-flight fetches after the interval is cleared.
  useEffect(() => {
    if (!selectedId || !isActive(selectedRunStatus)) return;
    let cancelled = false;
    // Restart the countdown bar whenever a new poll window opens (both when
    // polling begins and after each interval tick below).
    setPollCycle((c) => c + 1);
    const id = setInterval(() => {
      setPollCycle((c) => c + 1);
      // Re-request the page the reader is actually on, filters and sort
      // included, rather than resetting them under them.
      reloadDocs();
      fetchPipelineRun(selectedId)
        .then((info) => {
          if (!cancelled) setRunInfo(info);
        })
        .catch(() => {
          // Swallow poll errors — a transient network blip shouldn't interrupt
          // the display of the last-known state.
        });
    }, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [selectedId, selectedRunStatus, reloadDocs]);

  // Clear stale detail when the user switches runs; the documents hook resets
  // its own page because its fetcher identity changes with the run id.
  const handleSelectRun = (id: string) => {
    if (id === selectedId) return;
    setSelectedId(id);
    setRunInfo(null);
  };

  // Enrich each option with status + created date so runs are distinguishable
  // in the dropdown (names alone are often identical across re-runs).
  const runOptions: SelectOption[] = runs.map((r) => ({
    value: r.id,
    label: [
      r.name ?? r.id,
      r.status,
      r.createdAt ? formatDateTime(r.createdAt) : null,
    ]
      .filter(Boolean)
      .join("  ·  "),
  }));

  // The countdown bar is shown only while we're actively polling a live run.
  const isPolling = Boolean(selectedId) && isActive(selectedRunStatus);

  useEffect(() => {
    if (!runsLoading) onCountChange(runs.length);
  }, [onCountChange, runs.length, runsLoading]);

  useEffect(() => {
    onPollingChange(isPolling);
    return () => onPollingChange(false);
  }, [isPolling, onPollingChange]);

  return (
    <>
      {/* Poll-countdown bar: fills over one poll interval, restarting on each
          poll (keyed by pollCycle), so the user can see when the next data
          refresh will happen. Hidden when the pipeline isn't in progress. */}
      {isPolling && (
        <div
          className="mb-3 h-0.5 overflow-hidden rounded-full bg-surface-raised"
          role="progressbar"
          aria-label="Time until next data refresh"
          title="Live run — the bar shows when the data refreshes next"
        >
          <div
            key={pollCycle}
            className="h-full rounded-full bg-accent/60"
            style={{
              animation: `emd-poll-progress ${POLL_INTERVAL_MS}ms linear forwards`,
            }}
          />
        </div>
      )}

      {error && (
        <div className="mb-3">
          <ErrorBanner message={error} onDismiss={() => setError(null)} />
        </div>
      )}

      {/* Run selector */}
      <div className="mb-3">
        <Panel>
          <PanelHeader
            title="Select run"
            description={`${runs.length} run${runs.length === 1 ? "" : "s"} recorded`}
          />
          <PanelBody>
            {runsLoading ? (
              <SkeletonRows rows={1} className="p-0" />
            ) : runs.length === 0 ? (
              <EmptyState
                title="No indexing runs yet"
                description="Launch a pipeline to produce a run."
                size="inline"
              />
            ) : (
              <Select
                options={runOptions}
                value={selectedId ?? ""}
                onChange={(e) => handleSelectRun(e.target.value)}
                aria-label="Select run"
              />
            )}
          </PanelBody>
        </Panel>
      </div>

      {/* Initial loading state before the first fetch resolves */}
      {selectedId && loading && !runInfo && (
        <Panel className="mb-3">
          <LoadingState label="Loading run details…" />
        </Panel>
      )}

      {/* Run summary — shown as soon as we have run data.
          Only fields the run endpoint actually returns are shown; the API
          reports no worker identity, throughput or per-stage timeline, so
          those columns are absent rather than filled with placeholders. */}
      {selectedId && runInfo && (
        <Panel className="mb-3">
          <PanelHeader
            title="Run details"
            description={runInfo.name ?? undefined}
            actions={<StatusBadge status={runInfo.status as PipelineStatus} />}
          />
          <PanelBody>
            <MetricGrid className="mb-3">
              <MetricCard
                label="chunks_embedded"
                value={runInfo.chunksEmbedded}
                tone="ok"
              />
              <MetricCard
                label="chunks_pending"
                value={runInfo.chunksPending}
                tone={runInfo.chunksPending > 0 ? "warn" : "neutral"}
              />
              <MetricCard
                label="duration"
                value={formatDuration(runInfo.startedAt, runInfo.finishedAt)}
              />
              <MetricCard label="documents" value={docs.total || null} />
            </MetricGrid>
            <KeyValueList
              entries={[
                { label: "Run ID", value: <CodeValue value={selectedId} copyable /> },
                {
                  label: "Launched",
                  value: <CodeValue value={formatDateTime(runInfo.startedAt)} />,
                },
                {
                  label: "Finished",
                  value: <CodeValue value={formatDateTime(runInfo.finishedAt)} />,
                },
              ]}
            />
          </PanelBody>
        </Panel>
      )}

      {/* Indexed-documents table — rendered once a run is selected (uses
          loading/empty states internally to avoid a layout shift on first load).
          Fetch/parse progress lives on the dataset's preparation panel. */}
      {selectedId && (runInfo || loading) && (
        <Panel>
          <PanelHeader
            title="Indexed documents"
            description={
              docs.query.trim()
                ? `${docs.total} matching`
                : docs.total > 0
                  ? `${docs.total} total`
                  : undefined
            }
          />
          <Toolbar>
            <SearchInput
              value={docs.query}
              onValueChange={docs.setQuery}
              placeholder="Filter by document URL, status or error…"
              className="min-w-64 flex-1"
            />
          </Toolbar>
          <DataTable
            rows={docs.items}
            getRowKey={(t) => t.id}
            loading={docs.loading && docs.items.length === 0}
            error={docs.error}
            onRetry={docs.reload}
            sortKey={docs.sort}
            sortDir={docs.dir}
            onSortChange={docs.toggleSort}
            empty={
              <EmptyState
                title={
                  docs.query.trim()
                    ? "No matching documents"
                    : "No documents indexed yet"
                }
                description={
                  docs.query.trim()
                    ? "Try a different filter."
                    : "A run only picks up documents once its dataset has been prepared."
                }
                size="inline"
              />
            }
            footer={
              <Pagination
                total={docs.total}
                limit={docs.limit}
                offset={docs.offset}
                onOffsetChange={docs.setOffset}
                onLimitChange={docs.setLimit}
                itemLabel="document"
                loading={docs.loading}
              />
            }
            columns={[
              {
                key: "document",
                header: "Document",
                width: "40%",
                render: (t) => <CodeValue value={t.sourceUrl} copyable />,
                sortKey: "sourceUrl",
              },
              {
                key: "status",
                header: "Status",
                render: (t) => <DocumentStatusBadge status={t.status} />,
                sortKey: "status",
              },
              {
                key: "detail",
                header: "Detail",
                secondary: true,
                render: (t) =>
                  t.error ? (
                    <span
                      className="block max-w-xs truncate text-danger"
                      title={t.error}
                    >
                      {t.error}
                    </span>
                  ) : (
                    <span className="text-ink-muted">—</span>
                  ),
              },
              {
                key: "chunks",
                header: "Chunks",
                align: "right",
                render: (t) => t.chunkCount,
                sortKey: "chunkCount",
              },
              {
                key: "duration",
                header: "Indexing time",
                align: "right",
                render: (t) => (
                  <CodeValue value={formatDuration(t.createdAt, t.completedAt)} />
                ),
                sortKey: "createdAt",
              },
            ]}
          />
        </Panel>
      )}
    </>
  );
};

export default IndexingRunsTab;
