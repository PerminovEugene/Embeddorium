import React, { createContext, useContext } from "react";
import type { VariableGroup } from "../api/variableGroups";

export interface VariableGroupLibrary {
  groups: VariableGroup[];
  loading: boolean;
  error: string | null;
  reload: () => void;
}

const VariableGroupLibraryContext = createContext<VariableGroupLibrary | null>(
  null,
);

/**
 * The saved variable-group library, shared across the Search page.
 *
 * The Variables tab curates the library while the Search form consumes it, and
 * both stay mounted at once (the search form is hidden, not unmounted, when
 * another tab is active). Owning one fetch above them is what keeps a group
 * created in the tab from being missing in the form's picker until a reload.
 */
export const VariableGroupLibraryProvider: React.FC<{
  value: VariableGroupLibrary;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <VariableGroupLibraryContext.Provider value={value}>
    {children}
  </VariableGroupLibraryContext.Provider>
);

export const useVariableGroupLibrary = (): VariableGroupLibrary => {
  const ctx = useContext(VariableGroupLibraryContext);
  if (!ctx) {
    throw new Error(
      "useVariableGroupLibrary must be used inside VariableGroupLibraryProvider",
    );
  }
  return ctx;
};
