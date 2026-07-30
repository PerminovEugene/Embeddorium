import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import SearchPage from "./SearchPage";

vi.mock("../components/CompareComponent", async () => {
  const { useFormContext } = await import("../components/FormContext");

  const FormProbe = () => {
    const { state, updateInput } = useFormContext();
    const query = state.sourceInputs[0];
    return (
      <input
        aria-label="Transient query"
        value={query.text}
        onChange={(event) =>
          updateInput("source", query.id, event.target.value)
        }
      />
    );
  };

  return {
    default: FormProbe,
  };
});

vi.mock("../components/search-comparison/HistoryTab", () => ({
  default: () => <div>History content</div>,
}));

vi.mock("../hooks/useSavedSearches", () => ({
  useSavedSearches: () => ({
    summaries: [],
    byId: {},
    loading: false,
    error: null,
    total: 0,
    query: "",
    setQuery: vi.fn(),
    sort: "createdAt",
    dir: "desc",
    toggleSort: vi.fn(),
    limit: 25,
    setLimit: vi.fn(),
    offset: 0,
    setOffset: vi.fn(),
    reload: vi.fn(),
  }),
}));

vi.mock("../hooks/useSearchQueries", () => ({
  useSearchQueries: () => ({
    queries: [],
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
}));

vi.mock("../hooks/useVariableGroups", () => ({
  useVariableGroups: () => ({
    groups: [],
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
}));

vi.mock("../hooks/useSearchSelection", () => ({
  useSearchSelection: () => ({
    selectedIds: [],
    setSelectedIds: vi.fn(),
    allowDifferentInputs: false,
    setAllowDifferentInputs: vi.fn(),
    selectForComparison: vi.fn(),
    clear: vi.fn(),
  }),
}));

describe("SearchPage transient form state", () => {
  it("ignores legacy storage and discards the form after leaving its tab", async () => {
    const user = userEvent.setup();
    localStorage.setItem(
      "formState",
      JSON.stringify({
        sourceInputs: [{ id: "legacy", text: "stale query" }],
      }),
    );

    render(
      <MemoryRouter>
        <SearchPage />
      </MemoryRouter>,
    );

    const query = screen.getByLabelText("Transient query");
    expect(query).toHaveValue("");
    await waitFor(() => expect(localStorage.getItem("formState")).toBeNull());

    await user.type(query, "current draft");
    expect(query).toHaveValue("current draft");

    // Simulates a stale build in another browser tab rewriting the old key.
    localStorage.setItem("formState", "late stale value");
    await user.click(screen.getByRole("tab", { name: "History" }));
    expect(
      screen.queryByLabelText("Transient query"),
    ).not.toBeInTheDocument();
    expect(localStorage.getItem("formState")).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Search" }));
    expect(screen.getByLabelText("Transient query")).toHaveValue("");
  });
});
