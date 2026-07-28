import React from "react";
import { ChevronDown, ChevronUp, ChevronsUpDown } from "lucide-react";
import { EmptyState, ErrorState, SkeletonRows } from "./states";
import { cx } from "./cx";

export interface Column<T> {
  key: string;
  header: React.ReactNode;
  render: (row: T) => React.ReactNode;
  /**
   * Makes the column sortable *locally*. Return the comparable value for a row,
   * or null when the row has no value (nulls always sort last, either
   * direction). Ignored when the table sorts on the server — see `sortKey`.
   */
  sortValue?: (row: T) => string | number | null | undefined;
  /**
   * The API sort key for this column, for server-sorted tables. A column
   * without one is not sortable in that mode: only keys the endpoint declares
   * can be ordered by, and the server rejects anything else.
   */
  sortKey?: string;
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
  /**
   * Enables a leading checkbox column for batch selection. Supplying this
   * callback is what turns the column on; the parent owns the selected set so
   * the selection can drive actions (bulk delete, etc.) outside the table.
   */
  onSelectedKeysChange?: (next: Set<string>) => void;
  selectedKeys?: Set<string>;
  // Column key to sort by on first render. Local-sort mode only.
  initialSortKey?: string;
  initialSortDir?: "asc" | "desc";
  /**
   * Switches the table to server-sorted mode: rows are rendered in the order
   * given, and clicking a header calls `onSortChange` with the column's
   * `sortKey` instead of reordering locally. Sorting one page in the browser
   * would only reorder the rows already fetched, which reads as a sort of the
   * whole table but is not one.
   */
  sortKey?: string | null;
  sortDir?: "asc" | "desc";
  onSortChange?: (sortKey: string) => void;
  // Rendered below the rows. Pass a <Pagination /> for a server-paged table.
  footer?: React.ReactNode;
  className?: string;
}

type SortState = { key: string; dir: "asc" | "desc" } | null;

// Shared empty set so an unselected table keeps a stable reference.
const EMPTY_SELECTION: ReadonlySet<string> = new Set();

// Bare selection checkbox for the batch-select column. `indeterminate` has no
// HTML attribute, so it is applied to the DOM node via a ref. All logic runs in
// onClick (so the Shift modifier is available for range-select); onChange is a
// no-op that only keeps the controlled input from warning.
function SelectCheckbox({
  checked,
  indeterminate = false,
  label,
  onToggle,
}: {
  checked: boolean;
  indeterminate?: boolean;
  label: string;
  onToggle: (shiftKey: boolean) => void;
}) {
  const ref = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={checked}
      onChange={() => {}}
      onClick={(e) => {
        // Keep a click on the box from also toggling the row underneath it.
        e.stopPropagation();
        onToggle(e.shiftKey);
      }}
      className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-[var(--color-accent)]"
    />
  );
}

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
  onSelectedKeysChange,
  selectedKeys,
  initialSortKey,
  initialSortDir = "asc",
  sortKey,
  sortDir = "asc",
  onSortChange,
  footer,
  className,
}: DataTableProps<T>) {
  const [localSort, setLocalSort] = React.useState<SortState>(
    initialSortKey ? { key: initialSortKey, dir: initialSortDir } : null
  );

  // Presence of the callback is what selects server-sorted mode.
  const serverSorted = Boolean(onSortChange);
  // Memoised so the object identity is stable across renders — the sort memo
  // below depends on it and would otherwise recompute on every render.
  const sort = React.useMemo<SortState>(
    () =>
      serverSorted ? (sortKey ? { key: sortKey, dir: sortDir } : null) : localSort,
    [serverSorted, sortKey, sortDir, localSort],
  );

  const selectable = Boolean(onSelectedKeysChange);
  const selected = selectedKeys ?? EMPTY_SELECTION;
  // Last row toggled by a plain click — the anchor a Shift-click ranges from.
  const anchorRef = React.useRef<string | null>(null);

  const sorted = React.useMemo(() => {
    // Server-sorted tables render exactly what they were given: the order is
    // already the answer to the query.
    if (serverSorted || !sort) return rows;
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
  }, [rows, sort, columns, serverSorted]);

  // In server-sorted mode a column is identified by the API key the endpoint
  // accepts; locally it is identified by its own column key.
  const sortIdOf = (col: Column<T>) => (serverSorted ? col.sortKey : col.key);

  const toggleSort = (col: Column<T>) => {
    const id = sortIdOf(col);
    if (!id) return;
    if (serverSorted) {
      onSortChange?.(id);
      return;
    }
    setLocalSort((current) =>
      current?.key === id
        ? { key: id, dir: current.dir === "asc" ? "desc" : "asc" }
        : { key: id, dir: "asc" }
    );
  };

  // Select-all reflects the currently visible (sorted) rows, so filtering the
  // list never leaves the header checkbox claiming rows that are off-screen.
  const allKeys = sorted.map(getRowKey);
  const selectedCount = allKeys.filter((k) => selected.has(k)).length;
  const allSelected = allKeys.length > 0 && selectedCount === allKeys.length;
  const someSelected = selectedCount > 0 && !allSelected;

  // Toggle one row, or — with Shift held and an anchor set — select the whole
  // contiguous range from the anchor to this row. Range-select always adds, so
  // extending a selection never clears rows the user already ticked.
  const applySelect = (key: string, shiftKey: boolean) => {
    const keys = sorted.map(getRowKey);
    if (shiftKey && anchorRef.current && anchorRef.current !== key) {
      const from = keys.indexOf(anchorRef.current);
      const to = keys.indexOf(key);
      if (from !== -1 && to !== -1) {
        const [lo, hi] = from < to ? [from, to] : [to, from];
        const next = new Set(selected);
        for (const k of keys.slice(lo, hi + 1)) next.add(k);
        onSelectedKeysChange?.(next);
        return;
      }
    }
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    anchorRef.current = key;
    onSelectedKeysChange?.(next);
  };

  const toggleAll = () => {
    const next = new Set(selected);
    if (allSelected) for (const k of allKeys) next.delete(k);
    else for (const k of allKeys) next.add(k);
    onSelectedKeysChange?.(next);
  };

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
    // The footer sits outside the scroll container so a wide table scrolls
    // under fixed pagination controls rather than carrying them off-screen.
    <div className={cx("flex min-w-0 flex-col", className)}>
      <div className="min-w-0 overflow-x-auto">
      <table className="w-full border-collapse text-[12px]">
        <thead>
          <tr className="border-b border-line">
            {selectable && (
              <th
                scope="col"
                style={{ width: "2.5rem" }}
                className="bg-surface-panel px-2 py-1.5 text-center"
              >
                <SelectCheckbox
                  label={allSelected ? "Deselect all" : "Select all"}
                  checked={allSelected}
                  indeterminate={someSelected}
                  onToggle={toggleAll}
                />
              </th>
            )}
            {columns.map((col) => {
              const sortId = sortIdOf(col);
              const sortable = serverSorted
                ? Boolean(col.sortKey)
                : Boolean(col.sortValue);
              const active = Boolean(sortId) && sort?.key === sortId;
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
                      onClick={() => toggleSort(col)}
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
              const isActive = key === selectedKey;
              const isChecked = selected.has(key);
              // A selectable table makes the whole row toggle selection, so the
              // click target is the row, not just the checkbox.
              const clickable = selectable || Boolean(onRowClick);
              const activate = (shiftKey: boolean) => {
                if (selectable) applySelect(key, shiftKey);
                else onRowClick?.(row);
              };
              return (
                <tr
                  key={key}
                  tabIndex={clickable ? 0 : undefined}
                  aria-selected={
                    selectable ? isChecked : clickable ? isActive : undefined
                  }
                  onClick={clickable ? (e) => activate(e.shiftKey) : undefined}
                  onKeyDown={
                    clickable
                      ? (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            activate(e.shiftKey);
                          }
                        }
                      : undefined
                  }
                  className={cx(
                    "border-b border-line/60 transition-colors duration-150",
                    clickable && "cursor-pointer",
                    // Shift-click range selection would otherwise highlight text.
                    selectable && "select-none",
                    isActive
                      ? "bg-accent/10"
                      : isChecked
                        ? "bg-accent/5"
                        : clickable && "hover:bg-surface-raised"
                  )}
                >
                  {selectable && (
                    <td className="px-2 py-1.5 text-center align-middle">
                      <SelectCheckbox
                        label="Select row"
                        checked={isChecked}
                        onToggle={(shiftKey) => applySelect(key, shiftKey)}
                      />
                    </td>
                  )}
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
      {footer}
    </div>
  );
}
