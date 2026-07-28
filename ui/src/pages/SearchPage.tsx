import { useCallback, useState } from "react";
import { useSearchParams } from "react-router-dom";
import CompareComponent from "../components/CompareComponent";
import { FormProvider } from "../components/FormContext";
import CompareTab from "../components/search-comparison/CompareTab";
import HistoryTab from "../components/search-comparison/HistoryTab";
import QueriesTab from "../components/search-comparison/QueriesTab";
import VariablesTab from "../components/search-comparison/VariablesTab";
import { ComparisonView } from "../components/search-comparison/combine";
import InspectTab from "../components/search-inspect/InspectTab";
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
 * reload. State that spans tabs — the saved-search list, the comparison
 * selection, the search form — is owned here, so switching tabs never
 * discards work in progress.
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
      <Page
        title="Search"
        description={DESCRIPTIONS[active]}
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

        {/* FormProvider stays mounted across tabs so a half-filled search
            survives a detour into Compare or History. */}
        <FormProvider>
          <div hidden={active !== "search"}>
            <CompareComponent />
          </div>
        </FormProvider>

        {active === "inspect" && (
          <InspectTab
            summaries={savedSearches.summaries}
            summariesLoading={savedSearches.loading}
            error={savedSearches.error}
            searchId={inspectedId}
            onSelect={setInspected}
          />
        )}

        {active === "compare" && (
          <CompareTab
            summaries={savedSearches.summaries}
            summariesLoading={savedSearches.loading}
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
    </VariableGroupLibraryProvider>
  );
};

export default SearchPage;
