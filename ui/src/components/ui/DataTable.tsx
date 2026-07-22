import React from "react";
import { ChevronDown, ChevronUp, ChevronsUpDown } from "lucide-react";
import { EmptyState, ErrorState, SkeletonRows } from "./states";
import { cx } from "./cx";

export interface Column<T> {
  key: string;
  header: React.ReactNode;
  render: (row: T) => React.ReactNode;
  /**
   * Makes the column sortable. Return the comparable value for a row, or null
   * when the row has no value (nulls always sort last, either direction).
   */
  sortValue?: (row: T) => string | number | null | undefined;
  // Any CSS width, e.g. "8rem" or "1fr". Omit to size to content.
  width?: string;
  align?: "left" | "right";
  // Hidden below 1280px, for columns that are useful but not essential.
  secondary?: boolean;
}

interface DataTableProps<T> {
  columns: Column<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  // Rendered when there are no rows and nothing failed.
  empty?: React.ReactNode;
  // Makes rows activatable by click and by Enter/Space.
  onRowClick?: (row: T) => void;
  selectedKey?: string | null;
  // Column key to sort by on first render.
  initialSortKey?: string;
  initialSortDir?: "asc" | "desc";
  className?: string;
}

type SortState = { key: string; dir: "asc" | "desc" } | null;

/**
 * Dense, sortable table. Owns only presentation and sort state — filtering,
 * fetching and selection semantics stay with the page.
 */
export function DataTable<T>({
  columns,
  rows,
  getRowKey,
  loading = false,
  error = null,
  onRetry,
  empty,
  onRowClick,
  selectedKey,
  initialSortKey,
  initialSortDir = "asc",
  className,
}: DataTableProps<T>) {
  const [sort, setSort] = React.useState<SortState>(
    initialSortKey ? { key: initialSortKey, dir: initialSortDir } : null
  );

  const sorted = React.useMemo(() => {
    if (!sort) return rows;
    const column = columns.find((c) => c.key === sort.key);
    if (!column?.sortValue) return rows;
    const factor = sort.dir === "asc" ? 1 : -1;
    // Copy first: the caller's array must not be mutated.
    return [...rows].sort((a, b) => {
      const av = column.sortValue!(a);
      const bv = column.sortValue!(b);
      // Missing values sink to the bottom regardless of direction, so
      // flipping the sort never surfaces a screenful of blanks.
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      if (typeof av === "number" && typeof bv === "number") {
        return (av - bv) * factor;
      }
      return String(av).localeCompare(String(bv), undefined, {
        numeric: true,
      }) * factor;
    });
  }, [rows, sort, columns]);

  const toggleSort = (key: string) =>
    setSort((current) =>
      current?.key === key
        ? { key, dir: current.dir === "asc" ? "desc" : "asc" }
        : { key, dir: "asc" }
    );

  const body = () => {
    if (loading) return <SkeletonRows rows={6} />;
    if (error) return <ErrorState message={error} onRetry={onRetry} />;
    if (sorted.length === 0) {
      return empty ?? <EmptyState title="No rows" size="inline" />;
    }
    return null;
  };

  const fallback = body();

  return (
    <div className={cx("min-w-0 overflow-x-auto", className)}>
      <table className="w-full border-collapse text-[12px]">
        <thead>
          <tr className="border-b border-line">
            {columns.map((col) => {
              const sortable = Boolean(col.sortValue);
              const active = sort?.key === col.key;
              return (
                <th
                  key={col.key}
                  scope="col"
                  style={col.width ? { width: col.width } : undefined}
                  aria-sort={
                    active
                      ? sort!.dir === "asc"
                        ? "ascending"
                        : "descending"
                      : sortable
                        ? "none"
                        : undefined
                  }
                  className={cx(
                    "px-2 py-1.5 text-[10px] font-semibold tracking-[0.08em] uppercase",
                    "bg-surface-panel text-ink-muted",
                    col.align === "right" ? "text-right" : "text-left",
                    col.secondary && "hidden xl:table-cell"
                  )}
                >
                  {sortable ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(col.key)}
                      className={cx(
                        "inline-flex cursor-pointer items-center gap-1 transition-colors duration-150",
                        "hover:text-ink",
                        active && "text-accent",
                        col.align === "right" && "flex-row-reverse"
                      )}
                    >
                      {col.header}
                      {active ? (
                        sort!.dir === "asc" ? (
                          <ChevronUp aria-hidden size={11} />
                        ) : (
                          <ChevronDown aria-hidden size={11} />
                        )
                      ) : (
                        <ChevronsUpDown
                          aria-hidden
                          size={11}
                          className="opacity-40"
                        />
                      )}
                    </button>
                  ) : (
                    col.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        {!fallback && (
          <tbody>
            {sorted.map((row) => {
              const key = getRowKey(row);
              const selected = key === selectedKey;
              const clickable = Boolean(onRowClick);
              return (
                <tr
                  key={key}
                  tabIndex={clickable ? 0 : undefined}
                  aria-selected={clickable ? selected : undefined}
                  onClick={clickable ? () => onRowClick!(row) : undefined}
                  onKeyDown={
                    clickable
                      ? (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onRowClick!(row);
                          }
                        }
                      : undefined
                  }
                  className={cx(
                    "border-b border-line/60 transition-colors duration-150",
                    clickable && "cursor-pointer",
                    selected
                      ? "bg-accent/10"
                      : clickable && "hover:bg-surface-raised"
                  )}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={cx(
                        "px-2 py-1.5 align-middle text-ink-dim",
                        col.align === "right" && "text-right tabular-nums",
                        col.secondary && "hidden xl:table-cell"
                      )}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        )}
      </table>
      {fallback}
    </div>
  );
}
