import { SearchSummary } from "../../api/searches";
import { SEARCH_COLORS } from "./colors";

interface SearchPickerProps {
  // One server page of the history — not the whole list.
  searches: SearchSummary[];
  /**
   * Every summary loaded this session, keyed by id. The selection spans the
   * whole history while `searches` is a single page, so the anchor that decides
   * what is comparable has to be resolved from here: looking it up in the
   * current page would lose the rule the moment the reader pages away from the
   * first selected search, and silently offer incompatible runs.
   */
  byId: Record<string, SearchSummary>;
  // Selection order matters: index in this array drives each search's color.
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  // When true, searches only need to share a dataset to be comparable; the
  // input text may differ between them.
  allowDifferentInputs: boolean;
}

// Format an ISO datetime string for display; returns "—" for null/undefined.
function formatDateTime(dt: string | null | undefined): string {
  if (!dt) return "—";
  return new Date(dt).toLocaleString();
}

// Checkbox list of saved searches. Results are only comparable between
// searches over the same dataset — and, unless different inputs are allowed,
// with the same input text — so once one search is selected every
// incompatible entry is hidden until the selection is cleared.
const SearchPicker: React.FC<SearchPickerProps> = ({
  searches,
  byId,
  selectedIds,
  onChange,
  allowDifferentInputs,
}) => {
  const anchor = selectedIds.length > 0 ? (byId[selectedIds[0]] ?? null) : null;

  const isCompatible = (s: SearchSummary) =>
    anchor === null ||
    (s.datasetName === anchor.datasetName &&
      (allowDifferentInputs || s.renderedText === anchor.renderedText));

  // Already-selected searches stay visible even if the compatibility rule
  // tightens (e.g. "allow different inputs" is toggled off mid-selection).
  const visible = searches.filter(
    (s) => selectedIds.includes(s.id) || isCompatible(s),
  );
  const hiddenCount = searches.length - visible.length;

  const toggle = (id: string) =>
    onChange(
      selectedIds.includes(id)
        ? selectedIds.filter((v) => v !== id)
        : [...selectedIds, id],
    );

  // An empty page is the caller's to explain — it distinguishes "nothing saved
  // yet" from "no match for the filter", which this component cannot see.
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line/15 text-left text-xs uppercase tracking-wide text-ink-muted">
            <th className="w-8 py-3 pr-2" aria-label="Select" />
            <th className="py-3 pr-4 font-semibold">Run</th>
            <th className="py-3 pr-4 font-semibold">Dataset</th>
            <th className="py-3 pr-4 font-semibold">Query</th>
            <th className="py-3 pr-4 font-semibold text-right">Top K</th>
            <th className="py-3 pr-4 font-semibold text-right">Results</th>
            <th className="py-3 pl-4 font-semibold text-right last:pr-1">
              Launched
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/10">
          {visible.map((s) => {
            const selected = selectedIds.includes(s.id);
            const colorIdx = selectedIds.indexOf(s.id);
            return (
              <tr
                key={s.id}
                onClick={() => toggle(s.id)}
                className={`text-ink transition-colors cursor-pointer hover:bg-accent/5 ${
                  selected ? "bg-accent/10" : ""
                }`}
              >
                <td className="py-3 pr-2">
                  <input
                    type="checkbox"
                    checked={selected}
                    onChange={() => toggle(s.id)}
                    onClick={(e) => e.stopPropagation()}
                    className="accent-accent w-4 h-4"
                    aria-label={`Select search on ${s.runName || s.pipelineId}`}
                  />
                </td>
                <td className="py-3 pr-4 max-w-[14rem]">
                  <span className="flex items-center gap-2">
                    {selected && (
                      <span
                        aria-hidden
                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${SEARCH_COLORS[colorIdx % SEARCH_COLORS.length]}`}
                      />
                    )}
                    <span
                      className="truncate font-medium"
                      title={s.runName || s.pipelineId}
                    >
                      {s.runName || s.pipelineId.slice(0, 8)}
                    </span>
                  </span>
                </td>
                <td className="py-3 pr-4 max-w-[10rem]">
                  <span className="block truncate" title={s.datasetName}>
                    {s.datasetName || "—"}
                  </span>
                </td>
                <td className="py-3 pr-4 max-w-xs">
                  <span className="block truncate" title={s.renderedText}>
                    {s.renderedText || "—"}
                  </span>
                </td>
                <td className="py-3 pr-4 text-right tabular-nums">
                  {s.topK ?? "—"}
                </td>
                <td className="py-3 pr-4 text-right tabular-nums">
                  {s.resultCount}
                </td>
                <td className="py-3 pl-4 last:pr-1 text-right whitespace-nowrap text-xs text-ink/70">
                  {formatDateTime(s.createdAt)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {hiddenCount > 0 && (
        <p className="mt-3 text-xs text-ink-muted">
          {hiddenCount} {hiddenCount === 1 ? "search" : "searches"} on this page
          hidden —{" "}
          {allowDifferentInputs
            ? "different dataset, so"
            : "different dataset or query, so"}{" "}
          not comparable with the current selection.
        </p>
      )}
    </div>
  );
};

export default SearchPicker;
