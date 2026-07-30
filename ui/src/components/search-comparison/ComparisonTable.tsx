import { useEffect, useMemo, useState } from "react";
import { DEFAULT_PAGE_SIZE } from "../../api/pagination";
import { Pagination } from "../ui";
import { SEARCH_COLORS } from "./colors";
import {
  buildChunkRows,
  buildDocumentGroups,
  buildRankGroups,
  ChunkRow,
  CombinedHit,
  ComparisonView,
  documentLabel,
} from "./combine";

interface ComparisonTableProps {
  hits: CombinedHit[];
  view: ComparisonView;
}

/**
 * What one page counts, per view.
 *
 * Paging happens in the unit the view is organised by — a chunk row in
 * "chunks", a whole document section in "documents", a whole rank section in
 * "ranks". Slicing the underlying rows instead would split a section across a
 * page boundary, where a half-listed document reads as missing results rather
 * than as a page break.
 */
const PAGE_ITEM_LABEL: Record<ComparisonView, string> = {
  chunks: "chunk",
  documents: "document",
  ranks: "rank",
};

// Column order mirrors the search results table: who searched, the chunk
// text, its source document, and the rank/score last.
const HEADER_ROW = (
  <tr className="border-b border-line/15 text-left text-xs uppercase tracking-wide text-ink-muted">
    <th className="py-3 pr-4 font-semibold first:pl-1">Search</th>
    <th className="py-3 pr-4 font-semibold">Chunk</th>
    <th className="py-3 pr-4 font-semibold">Document</th>
    <th className="py-3 pl-4 font-semibold whitespace-nowrap last:pr-1">
      Rank
    </th>
  </tr>
);

function formatScore(score: number | null): string {
  return score == null ? "" : ` (${score.toFixed(3)})`;
}

// Name of one search with its color dot, as stacked in the "Search" column.
function SearchChip({ hit }: { hit: CombinedHit }) {
  return (
    <span className="flex items-center gap-2 leading-6">
      <span
        aria-hidden
        className={`h-2.5 w-2.5 shrink-0 rounded-full ${SEARCH_COLORS[hit.colorIndex % SEARCH_COLORS.length]}`}
      />
      <span className="truncate" title={hit.searchName}>
        {hit.searchName}
      </span>
    </span>
  );
}

// Link to the source document (opens in a new tab), or a plain label when the
// document has no URL.
function DocumentCell({
  sourceUrl,
  documentId,
}: {
  sourceUrl: string | null;
  documentId: string | null;
}) {
  const label = documentLabel(sourceUrl, documentId);
  if (!sourceUrl) return <span className="text-ink/70">{label}</span>;
  return (
    <a
      href={sourceUrl}
      target="_blank"
      rel="noreferrer"
      title={sourceUrl}
      className="text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-accent break-all"
    >
      {label}
    </a>
  );
}

// Chunk text, clamped to a few lines; click toggles the full text.
function ChunkTextCell({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false);
  if (!text) return <span className="text-ink-muted">—</span>;
  return (
    <button
      type="button"
      onClick={() => setExpanded((v) => !v)}
      title={expanded ? "Click to collapse" : "Click to expand"}
      className={`block w-full cursor-pointer whitespace-pre-wrap text-left text-xs leading-5 text-ink/90 ${
        expanded ? "" : "line-clamp-3"
      }`}
    >
      {text}
    </button>
  );
}

// One deduplicated chunk row: the per-search chips and their ranks are
// stacked line-by-line in the same order, so name and rank read as pairs.
function ChunkRowTr({ row }: { row: ChunkRow }) {
  return (
    <tr className="text-ink align-top transition-colors hover:bg-accent/5">
      <td className="py-3 pr-4 first:pl-1 max-w-[16rem]">
        {row.hits.map((hit) => (
          <SearchChip key={`${hit.searchId}:${hit.rank}`} hit={hit} />
        ))}
      </td>
      <td className="py-3 pr-4">
        <ChunkTextCell text={row.chunkText} />
      </td>
      <td className="py-3 pr-4 max-w-[14rem] text-xs">
        <DocumentCell sourceUrl={row.sourceUrl} documentId={row.documentId} />
      </td>
      <td className="py-3 pl-4 last:pr-1 whitespace-nowrap tabular-nums">
        {row.hits.map((hit) => (
          <span key={`${hit.searchId}:${hit.rank}`} className="block leading-6">
            #{hit.rank + 1}
            <span className="text-xs text-ink-muted">
              {formatScore(hit.score)}
            </span>
          </span>
        ))}
      </td>
    </tr>
  );
}

// Full-width separator row used as the section header in grouped views.
function GroupHeaderTr({ children }: { children: React.ReactNode }) {
  return (
    <tr className="bg-accent/10">
      <td colSpan={4} className="px-1 py-2 text-xs font-semibold uppercase tracking-wide text-ink/70">
        {children}
      </td>
    </tr>
  );
}

// Combined results of the selected searches, rendered per the chosen view:
// "chunks" — one row per distinct chunk, listing every search that hit it;
// "documents" — the same rows, sectioned by source document;
// "ranks" — one row per hit, sectioned by rank (all #1 hits, then #2, …).
const ComparisonTable: React.FC<ComparisonTableProps> = ({ hits, view }) => {
  const chunkRows = useMemo(
    () => (view === "chunks" ? buildChunkRows(hits) : []),
    [hits, view],
  );
  const documentGroups = useMemo(
    () => (view === "documents" ? buildDocumentGroups(hits) : []),
    [hits, view],
  );
  const rankGroups = useMemo(
    () => (view === "ranks" ? buildRankGroups(hits) : []),
    [hits, view],
  );

  const [limit, setLimit] = useState(DEFAULT_PAGE_SIZE);
  const [offset, setOffset] = useState(0);

  // A different selection, stage or view changes what a page even counts, so
  // the reader returns to the first one instead of to an arbitrary slice of
  // results they have not seen the start of.
  useEffect(() => setOffset(0), [hits, view]);

  const total =
    view === "chunks"
      ? chunkRows.length
      : view === "documents"
        ? documentGroups.length
        : rankGroups.length;

  // Clamped on read rather than stored: the effect above resets the offset one
  // render later, and until it does an offset past the end would render an
  // empty table under a non-zero count.
  const start =
    offset < total ? offset : Math.max(0, Math.floor((total - 1) / limit) * limit);
  const end = start + limit;

  if (hits.length === 0) {
    return (
      <p className="text-sm text-ink-muted">
        The selected searches have no stored results.
      </p>
    );
  }

  return (
    // The footer sits outside the scroll container, so a wide table scrolls
    // under the pagination controls rather than carrying them off-screen.
    <div className="flex min-w-0 flex-col">
      <div className="min-w-0 overflow-x-auto">
      <table className="w-full text-sm">
        <thead>{HEADER_ROW}</thead>

        {view === "chunks" && (
          <tbody className="divide-y divide-line/10">
            {chunkRows.slice(start, end).map((row) => (
              <ChunkRowTr key={row.chunkKey} row={row} />
            ))}
          </tbody>
        )}

        {view === "documents" &&
          documentGroups.slice(start, end).map((group) => (
            <tbody
              key={group.documentKey}
              className="divide-y divide-line/10"
            >
              <GroupHeaderTr>
                <DocumentCell
                  sourceUrl={group.sourceUrl}
                  documentId={group.documentId}
                />
                <span className="ml-2 font-normal normal-case text-ink-muted">
                  {group.rows.length}{" "}
                  {group.rows.length === 1 ? "chunk" : "chunks"}
                </span>
              </GroupHeaderTr>
              {group.rows.map((row) => (
                <ChunkRowTr key={row.chunkKey} row={row} />
              ))}
            </tbody>
          ))}

        {view === "ranks" &&
          rankGroups.slice(start, end).map((group) => (
            <tbody key={group.rank} className="divide-y divide-line/10">
              <GroupHeaderTr>Rank #{group.rank + 1}</GroupHeaderTr>
              {group.hits.map((hit) => (
                <tr
                  key={`${hit.searchId}:${hit.rank}`}
                  className="text-ink align-top transition-colors hover:bg-accent/5"
                >
                  <td className="py-3 pr-4 first:pl-1 max-w-[16rem]">
                    <SearchChip hit={hit} />
                  </td>
                  <td className="py-3 pr-4">
                    <ChunkTextCell text={hit.chunkText} />
                  </td>
                  <td className="py-3 pr-4 max-w-[14rem] text-xs">
                    <DocumentCell
                      sourceUrl={hit.sourceUrl}
                      documentId={hit.documentId}
                    />
                  </td>
                  <td className="py-3 pl-4 last:pr-1 whitespace-nowrap tabular-nums">
                    #{hit.rank + 1}
                    <span className="text-xs text-ink-muted">
                      {formatScore(hit.score)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
      </table>
      </div>
      <Pagination
        total={total}
        limit={limit}
        offset={start}
        onOffsetChange={setOffset}
        onLimitChange={setLimit}
        itemLabel={PAGE_ITEM_LABEL[view]}
      />
    </div>
  );
};

export default ComparisonTable;
