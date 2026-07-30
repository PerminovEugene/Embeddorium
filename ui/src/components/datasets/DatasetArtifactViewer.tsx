import React, { useEffect, useMemo, useState } from "react";
import {
  DatasetArtifactContent,
  DatasetArtifactKind,
  fetchDatasetArtifactContent,
} from "../../api/datasetArtifacts";
import { useDatasetArtifacts } from "../../hooks/useDatasetArtifacts";
import { FileTextViewer } from "../common/FileTextViewer";
import {
  Badge,
  Button,
  CodeValue,
  EmptyState,
  ErrorState,
  LoadingState,
  Pagination,
  Panel,
  PanelBody,
  PanelHeader,
  SearchInput,
  Toggle,
  cx,
} from "../ui";
import DatasetArtifactOutcomeBadge from "./DatasetArtifactOutcomeBadge";

// Matches the server's MAX_CONTENT_CHARS: one page is the largest window the
// content endpoint will return in a single response.
export const PAGE_SIZE = 200_000;

const DatasetArtifactViewer: React.FC<{ datasetId: string }> = ({
  datasetId,
}) => {
  const {
    items,
    total,
    loading,
    error,
    reload,
    query,
    setQuery,
    limit,
    setLimit,
    offset,
    setOffset,
  } = useDatasetArtifacts(datasetId);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [requestedKind, setRequestedKind] =
    useState<DatasetArtifactKind>("parsed");
  const [content, setContent] = useState<DatasetArtifactContent | null>(null);
  const [contentLoading, setContentLoading] = useState(false);
  const [contentError, setContentError] = useState<string | null>(null);
  // The read window is keyed by the artifact it belongs to, so selecting
  // another source (or flipping raw/parsed) reads as page 1 without an extra
  // render — and therefore without a wasted request for a stale offset.
  const [readWindow, setReadWindow] = useState<{ key: string; start: number }>({
    key: "",
    start: 0,
  });

  // Only sources that actually stored a file can be opened. This narrows the
  // *current page* rather than the query, so the paging controls keep counting
  // sources, not readable ones — a page can legitimately be all in-progress.
  const inspectable = useMemo(
    () => items.filter((item) => item.rawArtifact || item.parsedArtifact),
    [items],
  );

  useEffect(() => {
    setSelectedId((current) =>
      current && inspectable.some((item) => item.id === current)
        ? current
        : (inspectable[0]?.id ?? null),
    );
  }, [inspectable]);

  const selected = useMemo(
    () => inspectable.find((item) => item.id === selectedId) ?? null,
    [inspectable, selectedId],
  );

  const kind: DatasetArtifactKind | null = selected
    ? requestedKind === "parsed" && selected.parsedArtifact
      ? "parsed"
      : requestedKind === "raw" && selected.rawArtifact
        ? "raw"
        : selected.parsedArtifact
          ? "parsed"
          : selected.rawArtifact
            ? "raw"
            : null
    : null;

  const viewKey = selected && kind ? `${selected.id}:${kind}` : "";
  const windowStart = readWindow.key === viewKey ? readWindow.start : 0;

  useEffect(() => {
    if (!selected || !kind) {
      setContent(null);
      return;
    }
    let active = true;
    setContent(null);
    setContentLoading(true);
    setContentError(null);
    fetchDatasetArtifactContent(datasetId, selected.id, kind, {
      start: windowStart,
      end: windowStart + PAGE_SIZE,
    })
      .then((loaded) => {
        if (active) setContent(loaded);
      })
      .catch((err: unknown) => {
        if (active) {
          setContentError(
            err instanceof Error ? err.message : "Failed to load artifact",
          );
        }
      })
      .finally(() => {
        if (active) setContentLoading(false);
      });
    return () => {
      active = false;
    };
  }, [datasetId, selected, kind, windowStart]);

  // The search box filters on the server, so the page already *is* the result.
  const visible = inspectable;

  if (error) {
    return (
      <ErrorState message={error} onRetry={reload} size="inline" />
    );
  }
  // Only bail out to a full-page empty state when the dataset genuinely has
  // nothing — with a search active the reader still needs the search box.
  if (!loading && total === 0 && !query.trim()) {
    return (
      <EmptyState
        title="No source artifacts"
        description="Prepare this dataset to produce raw and parsed source files."
      />
    );
  }

  const hasBoth = Boolean(selected?.rawArtifact && selected?.parsedArtifact);

  return (
    <div className="grid min-h-0 grid-cols-1 gap-3 xl:grid-cols-[20rem_1fr]">
      <Panel className="flex min-h-0 flex-col">
        <PanelHeader
          title="Sources"
          description={
            query.trim() ? `${total} matching` : `${total} prepared sources`
          }
        />
        <PanelBody padding="tight" className="border-b border-line">
          <SearchInput
            value={query}
            onValueChange={setQuery}
            placeholder="Filter files and URLs…"
          />
        </PanelBody>
        {/* No vh cap: this panel already gets a definite height from the
            workspace page, and capping it again produced a second scrollbar
            that stopped short of the panel's own bottom edge. */}
        <PanelBody padding="none" className="min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <LoadingState label="Loading source artifacts…" />
          ) : visible.length === 0 ? (
            <EmptyState
              title={
                query.trim()
                  ? "No matching sources"
                  : "No readable artifacts on this page"
              }
              size="inline"
            />
          ) : (
            <ul className="flex flex-col gap-1 p-2">
              {visible.map((item) => {
                const isSelected = item.id === selectedId;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(item.id);
                        setRequestedKind(
                          item.parsedArtifact ? "parsed" : "raw",
                        );
                      }}
                      className={cx(
                        "flex w-full cursor-pointer flex-col gap-1.5 rounded-sm",
                        "border px-2.5 py-2 text-left transition-colors",
                        isSelected
                          ? "border-accent bg-accent/10"
                          : "border-line bg-surface-input hover:border-accent/50",
                      )}
                    >
                      <span
                        className="block w-full truncate font-mono text-xs text-ink"
                        title={item.sourceUrl}
                      >
                        {item.sourceUrl}
                      </span>
                      <span className="flex items-center justify-between gap-2">
                        <DatasetArtifactOutcomeBadge outcome={item.outcome} />
                        <span className="text-2xs text-ink-muted">
                          {item.rawArtifact ? "raw" : ""}
                          {item.rawArtifact && item.parsedArtifact ? " + " : ""}
                          {item.parsedArtifact ? "parsed" : ""}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </PanelBody>
        <Pagination
          total={total}
          limit={limit}
          offset={offset}
          onOffsetChange={setOffset}
          onLimitChange={setLimit}
          itemLabel="source"
          loading={loading}
        />
      </Panel>

      <Panel className="min-w-0">
        <PanelHeader
          title={selected?.sourceUrl ?? "Source artifact"}
          description={
            selected?.contentType
              ? `${selected.contentType} · ${selected.status.replace(/_/g, " ")}`
              : selected?.status.replace(/_/g, " ")
          }
          actions={
            selected && (
              <Toggle
                id="dataset-artifact-kind"
                checked={kind === "parsed"}
                onCheckedChange={(parsed) =>
                  setRequestedKind(parsed ? "parsed" : "raw")
                }
                disabled={!hasBoth}
                label={kind === "parsed" ? "Parsed source" : "Raw source"}
                description={
                  hasBoth ? "Switch between raw and parsed" : "Only one artifact"
                }
              />
            )
          }
        />
        <PanelBody className="flex min-w-0 flex-col gap-3">
          {content && (
            <div className="grid min-w-0 gap-1 rounded-sm border border-line bg-surface-input p-2 sm:grid-cols-[7rem_1fr]">
              <span className="text-xs text-ink-muted">Stored path</span>
              <CodeValue
                value={content.artifact.path}
                copyable
                className="min-w-0"
              />
              <span className="text-xs text-ink-muted">Resolved path</span>
              <CodeValue
                value={content.artifact.resolvedPath}
                copyable
                className="min-w-0"
              />
              <span className="text-xs text-ink-muted">Text</span>
              <span className="flex items-center gap-2 text-xs text-ink-dim">
                <Badge tone={content.kind === "parsed" ? "ok" : "neutral"}>
                  {content.kind}
                </Badge>
                {content.length.toLocaleString()} characters
              </span>
            </div>
          )}

          {contentLoading ? (
            <LoadingState label={`Loading ${kind ?? "source"} text…`} />
          ) : contentError ? (
            <ErrorState message={contentError} size="inline" />
          ) : content ? (
            <>
              {content.length > PAGE_SIZE && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-ink-muted">
                    Characters {(content.start + 1).toLocaleString()}–
                    {content.end.toLocaleString()} of{" "}
                    {content.length.toLocaleString()} · page{" "}
                    {Math.floor(content.start / PAGE_SIZE) + 1} of{" "}
                    {Math.ceil(content.length / PAGE_SIZE)}
                  </p>
                  <span className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      onClick={() =>
                        setReadWindow({
                          key: viewKey,
                          start: Math.max(0, content.start - PAGE_SIZE),
                        })
                      }
                      disabled={content.start === 0}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      onClick={() =>
                        // Advance from the window the server actually returned,
                        // not from the one requested, so a server-side cap
                        // smaller than PAGE_SIZE never skips characters.
                        setReadWindow({ key: viewKey, start: content.end })
                      }
                      disabled={content.end >= content.length}
                    >
                      Next
                    </Button>
                  </span>
                </div>
              )}
              <FileTextViewer content={content.content} />
            </>
          ) : null}
        </PanelBody>
      </Panel>
    </div>
  );
};

export default DatasetArtifactViewer;
