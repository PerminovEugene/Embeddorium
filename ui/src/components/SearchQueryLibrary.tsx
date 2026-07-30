import React, { createContext, useContext } from "react";
import type { SearchQuery } from "../api/evaluation";

export interface SearchQueryLibrary {
  queries: SearchQuery[];
  loading: boolean;
  error: string | null;
  reload: () => void;
}

const SearchQueryLibraryContext = createContext<SearchQueryLibrary | null>(
  null,
);

/**
 * The saved Search Query library, shared across the Search page.
 *
 * Same reasoning as `VariableGroupLibrary`: the Queries tab curates the list
 * while the Search form picks from it, and the form stays mounted (hidden)
 * while another tab is active. One fetch owned above both is what keeps a query
 * saved in the tab — or by the form itself — from being missing in the picker
 * until a full page reload.
 */
export const SearchQueryLibraryProvider: React.FC<{
  value: SearchQueryLibrary;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <SearchQueryLibraryContext.Provider value={value}>
    {children}
  </SearchQueryLibraryContext.Provider>
);

/** The shared library, or null when rendered outside the Search page. */
export const useSearchQueryLibrary = (): SearchQueryLibrary | null =>
  useContext(SearchQueryLibraryContext);
