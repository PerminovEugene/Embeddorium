import React from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { PAGE_SIZE_OPTIONS } from "../../api/pagination";
import { IconButton } from "./Button";
import { Select } from "./inputs";
import { cx } from "./cx";

export interface PaginationProps {
  total: number;
  limit: number;
  offset: number;
  onOffsetChange: (next: number) => void;
  onLimitChange?: (next: number) => void;
  /** Noun for the row count, e.g. "source" → "1–50 of 240 sources". */
  itemLabel?: string;
  // Dims the range while a page is in flight, without collapsing the control —
  // a footer that disappears mid-fetch makes the whole table jump.
  loading?: boolean;
  pageSizeOptions?: number[];
  className?: string;
}

/**
 * Page footer: range readout, page-size picker, and first/prev/next/last.
 *
 * The range is stated in rows rather than page numbers ("51–100 of 240") because
 * it stays meaningful when the page size changes, and because `total` is the
 * server's count of *matching* rows — so it doubles as the result count for a
 * filtered view.
 *
 * Renders nothing when everything already fits on one page and the size cannot
 * be changed: a lone "1–3 of 3" with dead arrows is noise.
 */
export const Pagination: React.FC<PaginationProps> = ({
  total,
  limit,
  offset,
  onOffsetChange,
  onLimitChange,
  itemLabel = "row",
  loading = false,
  pageSizeOptions = PAGE_SIZE_OPTIONS,
  className,
}) => {
  const pageCount = Math.max(1, Math.ceil(total / limit));
  const currentPage = Math.floor(offset / limit) + 1;
  const first = total === 0 ? 0 : offset + 1;
  const last = Math.min(offset + limit, total);
  const atStart = offset <= 0;
  const atEnd = offset + limit >= total;

  if (total <= limit && !onLimitChange) return null;

  const go = (nextOffset: number) =>
    onOffsetChange(Math.max(0, Math.min(nextOffset, (pageCount - 1) * limit)));

  const plural = total === 1 ? itemLabel : `${itemLabel}s`;

  return (
    <div
      className={cx(
        "flex flex-wrap items-center justify-between gap-2 border-t border-line px-2 py-1.5",
        className,
      )}
    >
      <span
        aria-live="polite"
        className={cx(
          "text-[11px] tabular-nums text-ink-muted transition-opacity duration-150",
          loading && "opacity-50",
        )}
      >
        {total === 0 ? `No ${plural}` : `${first}–${last} of ${total} ${plural}`}
      </span>

      <div className="flex items-center gap-2">
        {onLimitChange && (
          <label className="flex items-center gap-1 text-[11px] text-ink-muted">
            <span className="hidden sm:inline">Per page</span>
            <Select
              aria-label="Rows per page"
              value={String(limit)}
              onChange={(event) => onLimitChange(Number(event.target.value))}
              options={pageSizeOptions.map((size) => ({
                value: String(size),
                label: String(size),
              }))}
              className="w-18"
            />
          </label>
        )}

        <div className="flex items-center gap-0.5">
          <IconButton
            size="sm"
            label="First page"
            disabled={atStart}
            onClick={() => go(0)}
            icon={<ChevronsLeft aria-hidden size={13} />}
          />
          <IconButton
            size="sm"
            label="Previous page"
            disabled={atStart}
            onClick={() => go(offset - limit)}
            icon={<ChevronLeft aria-hidden size={13} />}
          />
          <span className="px-1 text-[11px] tabular-nums text-ink-dim">
            {currentPage} / {pageCount}
          </span>
          <IconButton
            size="sm"
            label="Next page"
            disabled={atEnd}
            onClick={() => go(offset + limit)}
            icon={<ChevronRight aria-hidden size={13} />}
          />
          <IconButton
            size="sm"
            label="Last page"
            disabled={atEnd}
            onClick={() => go((pageCount - 1) * limit)}
            icon={<ChevronsRight aria-hidden size={13} />}
          />
        </div>
      </div>
    </div>
  );
};
