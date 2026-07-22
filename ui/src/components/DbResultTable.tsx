import React, { useState } from "react";
import { useFormContext } from "./FormContext";
import { DbMatch } from "./types";

type SortKey = keyof DbMatch;
type SortDirection = "asc" | "desc";

// Leading sortable columns. The chunk metadata (source / group / chunk # /
// document id) is collapsed into one non-sortable cell, and Score is rendered
// as the trailing column — both handled separately below.
const columns: { key: SortKey; label: string }[] = [
  { key: "queryText", label: "Query" },
  { key: "chunkText", label: "Chunk Text" },
];

// Cells align to the top so a tall chunk cell doesn't float its neighbours
// (query, metadata, score) into the vertical middle of the row.
const cellClass = "border border-line p-2 align-top";

// For a local dataset source_url is an absolute filesystem path; show just the
// file name (full path stays available as a tooltip).
const fileName = (path: string): string => path.split(/[\\/]/).pop() || path;

// Chunk text is raw document text: newlines and indentation are meaningful, so
// render it preformatted rather than letting HTML collapse it to one line.
// Clamped to a few lines by default; click toggles the full text.
const ChunkTextCell: React.FC<{ text: string | null }> = ({ text }) => {
  const [expanded, setExpanded] = useState(false);
  if (!text) return <span className="text-ink-muted">—</span>;
  return (
    <button
      type="button"
      onClick={() => setExpanded((v) => !v)}
      title={expanded ? "Click to collapse" : "Click to expand"}
      className={`block w-full cursor-pointer whitespace-pre-wrap break-words text-left font-mono text-xs leading-5 text-ink/90 ${
        expanded ? "max-h-[60vh] overflow-y-auto" : "line-clamp-6"
      }`}
    >
      {text}
    </button>
  );
};

const DbResultTable: React.FC = () => {
  // Default to the order the backend returned (best-first rank order). Score
  // semantics vary by strategy — keyword (BM25) scores are negated so lower is
  // better, while semantic/hybrid scores are higher-is-better — so we must not
  // re-sort by raw score. Users can still opt into a column sort by clicking a
  // header (null = keep received order).
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const { state } = useFormContext();
  const { dbMatches = [], selectedRun } = state;

  // Web runs expose a real URL (rendered as a link); local runs expose a file
  // path (rendered as a file name). Both surface inside the chunk metadata cell.
  const isLocal = selectedRun?.sourceType === "local";
  const sourceLabel = isLocal ? "File" : "Source";

  const handleSort = (key: SortKey) => {
    if (key === sortKey) {
      setSortDirection((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDirection("desc");
    }
  };

  const sortedMatches =
    sortKey === null
      ? dbMatches
      : [...dbMatches].sort((a, b) => {
          const aVal = a[sortKey];
          const bVal = b[sortKey];
          if (typeof aVal === "number" && typeof bVal === "number") {
            return sortDirection === "asc" ? aVal - bVal : bVal - aVal;
          }
          return sortDirection === "asc"
            ? String(aVal).localeCompare(String(bVal))
            : String(bVal).localeCompare(String(aVal));
        });

  const renderHeader = (label: string, key: SortKey) => {
    let arrow = "⇅";
    if (sortKey === key) arrow = sortDirection === "asc" ? "↑" : "↓";
    return (
      <th
        onClick={() => handleSort(key)}
        key={key}
        className={`border border-line p-2 text-left align-top cursor-pointer select-none ${
          sortKey === key ? "bg-surface-panel" : "bg-transparent"
        }`}
      >
        <span className="inline-flex items-center gap-1">
          {label}
          <span
            className={
              sortKey === key
                ? "text-base font-bold text-accent"
                : "text-base font-normal text-ink-muted"
            }
          >
            {arrow}
          </span>
        </span>
      </th>
    );
  };

  const colCount = columns.length + 2; // + chunk metadata + score columns

  const renderSource = (match: DbMatch) => {
    if (!match.sourceUrl) return "—";
    if (isLocal) {
      return (
        <span
          title={match.sourceUrl}
          className="inline-flex items-center gap-1 max-w-[220px] align-bottom"
        >
          <span aria-hidden>📄</span>
          <span className="truncate">{fileName(match.sourceUrl)}</span>
        </span>
      );
    }
    return (
      <a
        href={match.sourceUrl}
        target="_blank"
        rel="noreferrer"
        className="text-accent underline break-all"
      >
        {match.sourceUrl}
      </a>
    );
  };

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse min-w-[800px]">
        <thead>
          <tr>
            {columns.map((c) => renderHeader(c.label, c.key))}
            <th className="border border-line p-2 text-left align-top select-none">
              Chunk metadata
            </th>
            {renderHeader("Score", "score")}
          </tr>
        </thead>
        <tbody>
          {!sortedMatches.length ? (
            <tr>
              <td colSpan={colCount} className={`${cellClass} text-center`}>
                No data
              </td>
            </tr>
          ) : (
            sortedMatches.map((match, index) => (
              <tr key={`${match.source_id}-${match.chunkId}-${index}`}>
                <td className={`${cellClass} w-[18%] break-words`}>
                  {match.queryText}
                </td>
                <td className={`${cellClass} w-[52%]`}>
                  <ChunkTextCell text={match.chunkText ?? null} />
                </td>
                <td className={cellClass}>
                  <div className="flex flex-col gap-0.5 text-xs text-ink">
                    <span className="inline-flex items-baseline gap-1 max-w-[240px]">
                      <span className="font-medium shrink-0">{sourceLabel}:</span>{" "}
                      {renderSource(match)}
                    </span>
                    {/* Web runs identify the origin by dataset; local runs use
                        the ingest group instead. */}
                    {isLocal ? (
                      <span>
                        <span className="font-medium">Group:</span>{" "}
                        {match.group ?? "—"}
                      </span>
                    ) : (
                      <span>
                        <span className="font-medium">Dataset:</span>{" "}
                        {selectedRun?.group ?? "—"}
                      </span>
                    )}
                    <span>
                      <span className="font-medium">Chunk #:</span>{" "}
                      {match.chunkIndex ?? "—"}
                    </span>
                    <span
                      className="truncate max-w-[220px]"
                      title={match.documentId ?? undefined}
                    >
                      <span className="font-medium">Doc:</span>{" "}
                      {match.documentId ?? "—"}
                    </span>
                  </div>
                </td>
                <td className={`${cellClass} whitespace-nowrap tabular-nums`}>
                  {typeof match.score === "number" ? match.score.toFixed(4) : "—"}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
};

export default DbResultTable;
