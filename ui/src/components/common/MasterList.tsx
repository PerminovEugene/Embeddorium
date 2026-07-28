import React from "react";
import { SkeletonRows, cx } from "../ui";

interface MasterListProps<T> {
  items: T[];
  // Stable key for each item.
  getKey: (item: T) => string;
  // Renders the *content* of a row. Use `MasterListItem` to keep the internal
  // layout consistent across pages; `state.selected` lets a row react to
  // selection (e.g. emphasise its title).
  renderItem: (item: T, state: { selected: boolean }) => React.ReactNode;
  // Key of the currently selected item, if any.
  selectedKey?: string | null;
  onSelect?: (item: T) => void;
  // Shown when `items` is empty. A plain string gets the muted-note treatment;
  // pass a node (e.g. an <EmptyState/>) for something richer.
  empty?: React.ReactNode;
  // Swaps the list for skeleton rows.
  loading?: boolean;
  skeletonRows?: number;
  // Extra classes on the scroll container (height constraints, flex-1, …).
  className?: string;
  // Pinned above the rows — a search box for a server-filtered list.
  header?: React.ReactNode;
  // Pinned below the rows — a <Pagination /> for a server-paged list.
  footer?: React.ReactNode;
}

/**
 * The shared master-column list.
 *
 * It owns the row *shell* — the card surface, selection state, hover, and
 * click/keyboard affordances — so every registry-style list on every page
 * (providers, datasets, pipelines) reads as the same component with different
 * contents. Rows are cards rather than a single <button> so they can hold their
 * own actions (a native button can't nest buttons).
 */
function MasterList<T>({
  items,
  getKey,
  renderItem,
  selectedKey,
  onSelect,
  empty = "No items.",
  loading,
  skeletonRows = 6,
  className,
  header,
  footer,
}: MasterListProps<T>) {
  // Only the rows swap for a loading/empty state: the search box and pagination
  // must stay put, or filtering down to zero results would remove the very
  // control needed to widen the filter again.
  const rows = () => {
    if (loading) return <SkeletonRows rows={skeletonRows} />;
    if (items.length === 0) {
      return typeof empty === "string" ? (
        <p className="p-3 text-sm text-ink-muted">{empty}</p>
      ) : (
        <>{empty}</>
      );
    }
    return (
      <ul className={cx("flex flex-col gap-1.5 overflow-y-auto p-2", className)}>
        {items.map((item) => {
          const key = getKey(item);
          const selected = key === selectedKey;
          return (
            <li key={key}>
              <div
                role="button"
                tabIndex={0}
                aria-current={selected || undefined}
                onClick={() => onSelect?.(item)}
                onKeyDown={(e) => {
                  // Enter / Space activate, matching native button semantics.
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelect?.(item);
                  }
                }}
                className={cx(
                  "flex cursor-pointer flex-col gap-2 rounded-md border px-3 py-2.5",
                  "transition-colors duration-150 outline-none",
                  "focus-visible:ring-2 focus-visible:ring-accent/40",
                  selected
                    ? "border-accent bg-surface-input ring-2 ring-accent/40"
                    : "border-line bg-surface-input hover:border-accent/50"
                )}
              >
                {renderItem(item, { selected })}
              </div>
            </li>
          );
        })}
      </ul>
    );
  };

  // Without a header or footer this is the bare list it always was, so existing
  // callers keep their layout exactly.
  if (!header && !footer) return rows();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {header}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {rows()}
      </div>
      {footer}
    </div>
  );
}

interface MasterListItemProps {
  // Primary label — the name the user identifies the record by.
  title: React.ReactNode;
  // Top-right status/category badge (StatusBadge, PreparationBadge, …).
  badge?: React.ReactNode;
  // One-line secondary detail under the title.
  subtitle?: React.ReactNode;
  // Extra rows between the subtitle and the actions (chips, model name, …).
  meta?: React.ReactNode;
  // Bottom row of per-row actions. Handlers should stopPropagation so a click
  // on an action doesn't also select the row.
  actions?: React.ReactNode;
  // Emphasise the title when the row is selected.
  selected?: boolean;
}

/**
 * Consistent internal layout for a `MasterList` row. Every slot is optional, so
 * a page fills only what it has — but the vertical rhythm, truncation and badge
 * placement stay identical everywhere.
 */
export const MasterListItem: React.FC<MasterListItemProps> = ({
  title,
  badge,
  subtitle,
  meta,
  actions,
  selected,
}) => (
  <>
    <div className="flex items-center justify-between gap-2">
      <span
        className={cx(
          "truncate text-[13px] font-medium",
          selected ? "text-ink" : "text-ink-dim"
        )}
      >
        {title}
      </span>
      {badge && <span className="shrink-0">{badge}</span>}
    </div>
    {subtitle && (
      <span className="truncate text-[11px] text-ink-muted">{subtitle}</span>
    )}
    {meta}
    {actions && (
      <div className="flex items-center gap-2 pt-0.5">{actions}</div>
    )}
  </>
);

export default MasterList;
