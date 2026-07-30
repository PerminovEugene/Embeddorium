import React, { useEffect, useMemo, useState } from "react";
import { ChevronDown, History, RotateCcw, Search } from "lucide-react";
import { EvaluationRun } from "../../api/evaluation";
import { SearchSummary, fetchSearchSummaries } from "../../api/searches";
import {
  PipelineConfig,
  defaultPipeline,
  executionPlan,
  fromWireConfig,
} from "../search-config/pipeline";
import { Button, DropdownMenu } from "../ui";
import type { MenuItem } from "../ui";

interface Props {
  // Earlier runs of this set, newest first. Their configs are the most likely
  // starting point: a benchmark is usually re-run with one knob changed.
  runs: EvaluationRun[];
  onApply: (pipeline: PipelineConfig, source: string) => void;
  disabled?: boolean;
}

// How many distinct configurations to offer per source. A long menu of
// near-identical configs is worse than a short one; the Search Lab has the
// full history for anything older.
const MENU_LIMIT = 8;

// Executions to read before deduplicating. History stores one row per query, so
// a handful of configurations can easily span dozens of rows — scanning only
// `MENU_LIMIT` of them would usually surface a single config.
const HISTORY_SCAN = 40;

/** One-line description of what a config will do, e.g. "50 vector → top 10". */
const planOf = (config: unknown): string =>
  executionPlan(fromWireConfig(config)).compact;

const shorten = (text: string, max = 34): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * Adopt a configuration that already exists somewhere in the workspace.
 *
 * Two sources, and the distinction matters:
 *
 * * **Previous runs of this set** — the comparison case. Re-running a benchmark
 *   with one stage changed is the core loop of tuning, and retyping four stages
 *   to change one number is where a config silently drifts from the run it was
 *   meant to be compared against.
 * * **Saved searches** — the promotion case. A retrieval setup is normally
 *   arrived at interactively in the Search Lab; this carries that exact setup
 *   into a scored benchmark instead of making the user rebuild it from memory.
 *
 * Applying a preset only fills the form. Nothing runs until the user says so,
 * and every adopted value stays visible and editable in the stages below — so
 * a preset can never smuggle in a setting the user did not see.
 */
const StartFromMenu: React.FC<Props> = ({ runs, onApply, disabled }) => {
  const [searches, setSearches] = useState<SearchSummary[]>([]);
  const [searchesFailed, setSearchesFailed] = useState(false);

  // Loaded once when the panel mounts: the menu must open with its contents
  // already resolved, since a menu that populates after opening moves the item
  // under the pointer.
  useEffect(() => {
    let active = true;
    fetchSearchSummaries({ limit: HISTORY_SCAN, sort: "createdAt", dir: "desc" })
      .then((page) => {
        if (active) setSearches(page.items);
      })
      .catch(() => {
        // A missing search history must not break launching a run — the other
        // two sources still work, so this degrades instead of erroring.
        if (active) setSearchesFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const items = useMemo<MenuItem[]>(() => {
    const entries: MenuItem[] = [
      {
        id: "defaults",
        icon: <RotateCcw size={12} />,
        label: (
          <MenuRow
            title="Reset to defaults"
            detail={executionPlan(defaultPipeline()).compact}
          />
        ),
        onSelect: () => onApply(defaultPipeline(), "the defaults"),
      },
    ];

    if (runs.length > 0) {
      entries.push({
        id: "runs-heading",
        label: <MenuHeading>Previous runs of this set</MenuHeading>,
        onSelect: () => {},
        disabled: true,
      });
      for (const run of runs.slice(0, MENU_LIMIT)) {
        const names = (run.config.pipelines ?? []).map((p) => p.name);
        entries.push({
          id: `run-${run.id}`,
          icon: <History size={12} />,
          label: (
            <MenuRow
              title={shorten(names.join(" vs ") || "Run")}
              detail={planOf(run.config.searchConfig)}
            />
          ),
          onSelect: () =>
            onApply(
              fromWireConfig(run.config.searchConfig),
              `a previous run${names.length ? ` of ${names[0]}` : ""}`,
            ),
        });
      }
    }

    // One entry per distinct *configuration*. History records an execution per
    // query, so a retrieval setup used for five queries appears five times —
    // and as menu items those are the same choice, indistinguishable to read
    // and identical to apply. The earliest listed (most recent) one wins.
    const seenPlans = new Set<string>();
    const distinct = searches
      .filter((search) => {
        const plan = planOf(search.searchConfig);
        if (seenPlans.has(plan)) return false;
        seenPlans.add(plan);
        return true;
      })
      .slice(0, MENU_LIMIT);

    if (distinct.length > 0) {
      entries.push({
        id: "searches-heading",
        label: <MenuHeading>Saved searches</MenuHeading>,
        onSelect: () => {},
        disabled: true,
      });
      for (const search of distinct) {
        entries.push({
          id: `search-${search.id}`,
          icon: <Search size={12} />,
          label: (
            <MenuRow
              title={shorten(search.renderedText || search.runName)}
              detail={planOf(search.searchConfig)}
            />
          ),
          onSelect: () =>
            onApply(
              fromWireConfig(search.searchConfig),
              `the search "${shorten(search.renderedText, 24)}"`,
            ),
        });
      }
    }

    if (runs.length === 0 && distinct.length === 0) {
      entries.push({
        id: "empty",
        label: (
          <span className="type-meta text-ink-muted">
            {searchesFailed
              ? "Saved searches are unavailable."
              : "No earlier runs or saved searches to copy from yet."}
          </span>
        ),
        onSelect: () => {},
        disabled: true,
      });
    }

    return entries;
  }, [runs, searches, searchesFailed, onApply]);

  return (
    <DropdownMenu
      items={items}
      trigger={(props) => (
        <Button {...props} size="sm" disabled={disabled}>
          Start from
          <ChevronDown size={12} aria-hidden />
        </Button>
      )}
    />
  );
};

const MenuHeading: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="type-section-label block pt-1 text-ink-muted">
    {children}
  </span>
);

/** Name on top, the config it resolves to underneath — never the name alone. */
const MenuRow: React.FC<{ title: string; detail: string }> = ({
  title,
  detail,
}) => (
  <span className="flex min-w-0 flex-col">
    <span className="truncate text-ink-dim">{title}</span>
    <span className="truncate font-mono text-2xs text-ink-muted">{detail}</span>
  </span>
);

export default StartFromMenu;
