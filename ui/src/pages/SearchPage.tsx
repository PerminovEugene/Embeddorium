import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import CompareComponent from "../components/CompareComponent";
import { FormProvider } from "../components/FormContext";
import CompareTab from "../components/search-comparison/CompareTab";
import HistoryTab from "../components/search-comparison/HistoryTab";
import QueriesTab from "../components/search-comparison/QueriesTab";
import { ComparisonView } from "../components/search-comparison/combine";
import { useSavedSearches } from "../hooks/useSavedSearches";
import { useSearchQueries } from "../hooks/useSearchQueries";
import { useSearchSelection } from "../hooks/useSearchSelection";
import { Badge, ErrorBanner, Page, Tabs } from "../components/ui";

type TabId = "search" | "compare" | "history" | "queries";

const TAB_IDS: TabId[] = ["search", "compare", "history", "queries"];

const DESCRIPTIONS: Record<TabId, string> = {
  search:
    "Query an indexed collection, or compare embeddings for hand-written inputs.",
  compare: "Compare stored results from saved search runs side by side.",
  history: "Every saved search launch, with the results it returned.",
  queries: "Saved queries you can reuse across searches and evaluations.",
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
  const selection = useSearchSelection(savedSearches.summaries);
  const [view, setView] = useState<ComparisonView>("chunks");

  const goToTab = (id: string) => {
    const next = new URLSearchParams(params);
    // "search" is the default view, so it stays out of the URL.
    if (id === "search") next.delete("tab");
    else next.set("tab", id);
    setParams(next, { replace: true });
  };

  const compareFromHistory = (id: string) => {
    selection.selectForComparison(id);
    goToTab("compare");
  };

  return (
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
            {
              id: "compare",
              label: "Compare",
              count: selection.selectedIds.length || undefined,
            },
            {
              id: "history",
              label: "History",
              count: savedSearches.summaries.length || undefined,
            },
            {
              id: "queries",
              label: "Queries",
              count: savedQueries.queries.length || undefined,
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
        />
      )}

      {active === "queries" && (
        <QueriesTab
          queries={savedQueries.queries}
          loading={savedQueries.loading}
          error={savedQueries.error}
          onChanged={savedQueries.reload}
          onRetry={savedQueries.reload}
        />
      )}
    </Page>
  );
};

export default SearchPage;
