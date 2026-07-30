import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import CompareComponent from "../components/CompareComponent";
import { FormProvider } from "../components/FormContext";
import CompareTab from "../components/search-comparison/CompareTab";
import HistoryTab from "../components/search-comparison/HistoryTab";
import QueriesTab from "../components/search-comparison/QueriesTab";
import VariablesTab from "../components/search-comparison/VariablesTab";
import { ComparisonView } from "../components/search-comparison/combine";
import InspectTab from "../components/search-inspect/InspectTab";
import { SearchQueryLibraryProvider } from "../components/SearchQueryLibrary";
import { VariableGroupLibraryProvider } from "../components/VariableGroupLibrary";
import { useSavedSearches } from "../hooks/useSavedSearches";
import { useSearchQueries } from "../hooks/useSearchQueries";
import { useSearchSelection } from "../hooks/useSearchSelection";
import { useVariableGroups } from "../hooks/useVariableGroups";
import { Badge, ErrorBanner, Page, Tabs } from "../components/ui";

type TabId =
  | "search"
  | "inspect"
  | "compare"
  | "history"
  | "queries"
  | "variables";

const TAB_IDS: TabId[] = [
  "search",
  "inspect",
  "compare",
  "history",
  "queries",
  "variables",
];

const DESCRIPTIONS: Record<TabId, string> = {
  search:
    "Query an indexed collection, or compare embeddings for hand-written inputs.",
  inspect:
    "Trace one search through every retrieval stage, and see where its results sit in vector space.",
  compare: "Compare stored results from saved search runs side by side.",
  history: "Every saved search launch, with the results it returned.",
  queries: "Saved queries you can reuse across searches and evaluations.",
  variables:
    "Reusable sets of positional values that fill {{0}}, {{1}} … in query templates.",
};

/**
 * The search workspace: running a search, comparing saved runs and browsing
 * the history are three views of the same activity, so they are tabs on one
 * page rather than separate routes.
 *
 * The active tab lives in `?tab=` so a view stays linkable and survives a
 * reload. Saved-search and comparison state is owned here because those views
 * work together. The launch form is deliberately scoped to the Search tab so
 * leaving it discards unused inputs and results.
 */
const SearchPage = () => {
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const active: TabId = TAB_IDS.includes(requested as TabId)
    ? (requested as TabId)
    : "search";

  const savedSearches = useSavedSearches();
  const savedQueries = useSearchQueries();
  // Owned here rather than inside the search form: the Variables tab curates
  // the same library the form picks from, and both are mounted at once.
  const variableGroups = useVariableGroups();
  const selection = useSearchSelection(savedSearches.byId);
  const [view, setView] = useState<ComparisonView>("chunks");

  // Every URL update goes through the functional form, so two updates fired in
  // the same handler (select a search, then switch to Inspect) compose instead
  // of the second one overwriting the first from a stale snapshot.
  const goToTab = useCallback(
    (id: string) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          // "search" is the default view, so it stays out of the URL.
          if (id === "search") next.delete("tab");
          else next.set("tab", id);
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  // The page-level lists are fetched when the page mounts, but a tab is opened
  // long after that — a search run on the Search tab, or a query saved from the
  // form, would otherwise be missing from History, Inspect and the tab counts
  // until a full reload. Refresh what a tab reads whenever it becomes active.
  // Silently: the rows already on screen stay put while the request is in
  // flight, so returning to a tab is not a flash of skeletons.
  const { reload: reloadSearches } = savedSearches;
  const { reload: reloadQueries } = savedQueries;
  const { reload: reloadGroups } = variableGroups;
  const shownTab = useRef(active);

  useEffect(() => {
    // Skips the first run: the tab shown on mount is already fetching.
    if (shownTab.current === active) return;
    shownTab.current = active;
    switch (active) {
      case "inspect":
      case "compare":
      case "history":
        reloadSearches({ silent: true });
        break;
      case "queries":
        reloadQueries();
        break;
      case "variables":
        reloadGroups();
        break;
      case "search":
        // The form picks from both libraries, so both must be current.
        reloadQueries();
        reloadGroups();
        break;
    }
  }, [active, reloadSearches, reloadQueries, reloadGroups]);

  const compareFromHistory = (id: string) => {
    selection.selectForComparison(id);
    goToTab("compare");
  };

  // Inspect works on exactly one search, so its selection lives in `?search=`
  // rather than in the multi-select comparison state.
  const inspectedId = params.get("search");

  const setInspected = useCallback(
    (id: string | null) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (id) next.set("search", id);
          else next.delete("search");
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const inspectFromHistory = (id: string) => {
    setInspected(id);
    goToTab("inspect");
  };

  return (
    <VariableGroupLibraryProvider value={variableGroups}>
      <SearchQueryLibraryProvider value={savedQueries}>
        <Page
          title="Search"
          description={DESCRIPTIONS[active]}
          // Inspect is a two-pane workbench — the trace and the plot share a
          // highlight, so both have to stay on screen and scroll inside
          // themselves. Every other tab here is a single column to read down.
          layout={active === "inspect" ? "workspace" : "document"}
          badge={
            active === "compare" && selection.selectedIds.length > 0 ? (
              <Badge tone="accent" mono>
                {selection.selectedIds.length} selected
              </Badge>
            ) : undefined
          }
          tabs={
            <Tabs
              tabs={[
                { id: "search", label: "Search" },
                { id: "inspect", label: "Inspect" },
                {
                  id: "compare",
                  label: "Compare",
                  count: selection.selectedIds.length || undefined,
                },
                {
                  id: "history",
                  label: "History",
                  count: savedSearches.total || undefined,
                },
                {
                  id: "queries",
                  label: "Queries",
                  count: savedQueries.queries.length || undefined,
                },
                {
                  id: "variables",
                  label: "Variables",
                  count: variableGroups.groups.length || undefined,
                },
              ]}
              activeId={active}
              onChange={goToTab}
              className="border-b-0"
            />
          }
        >
          {/* Compare has no list of its own to fail into — History renders the
            same failure inside its table, so it is excluded here. */}
          {savedSearches.error && active === "compare" && (
            <div className="mb-3">
              <ErrorBanner message={savedSearches.error} />
            </div>
          )}

          {/* Form state is transient. Unmounting the provider when the reader
            leaves this tab releases queries, configuration and result data. */}
          {active === "search" && (
            <FormProvider>
              <CompareComponent />
            </FormProvider>
          )}

          {active === "inspect" && (
            <InspectTab
              summaries={savedSearches.summaries}
              summariesLoading={savedSearches.loading}
              error={savedSearches.error}
              searchId={inspectedId}
              onSelect={setInspected}
            />
          )}

          {/* Compare and History page the same list through one paged
            resource, so a page or filter chosen in either is still in force in
            the other. Both render the controls that drive it, so that shared
            state is never invisible from the tab it is affecting. */}
          {active === "compare" && (
            <CompareTab
              summaries={savedSearches.summaries}
              byId={savedSearches.byId}
              summariesLoading={savedSearches.loading}
              total={savedSearches.total}
              query={savedSearches.query}
              onQueryChange={savedSearches.setQuery}
              limit={savedSearches.limit}
              onLimitChange={savedSearches.setLimit}
              offset={savedSearches.offset}
              onOffsetChange={savedSearches.setOffset}
              selection={selection}
              view={view}
              onViewChange={setView}
            />
          )}

          {active === "history" && (
            <HistoryTab
              summaries={savedSearches.summaries}
              loading={savedSearches.loading}
              error={savedSearches.error}
              onRetry={savedSearches.reload}
              onCompare={compareFromHistory}
              onInspect={inspectFromHistory}
              total={savedSearches.total}
              query={savedSearches.query}
              onQueryChange={savedSearches.setQuery}
              sortKey={savedSearches.sort}
              sortDir={savedSearches.dir}
              onSortChange={savedSearches.toggleSort}
              limit={savedSearches.limit}
              onLimitChange={savedSearches.setLimit}
              offset={savedSearches.offset}
              onOffsetChange={savedSearches.setOffset}
            />
          )}

          {active === "queries" && (
            <QueriesTab onChanged={savedQueries.reload} />
          )}

          {active === "variables" && (
            <VariablesTab onChanged={variableGroups.reload} />
          )}
        </Page>
      </SearchQueryLibraryProvider>
    </VariableGroupLibraryProvider>
  );
};

export default SearchPage;
