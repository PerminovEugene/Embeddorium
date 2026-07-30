import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import EvaluationPage from "./EvaluationPage";
import { EvaluationSet } from "../api/evaluation";

const set = (over: Partial<EvaluationSet> = {}): EvaluationSet => ({
  id: "set-1",
  datasetId: "ds-1",
  datasetName: "Support docs",
  name: "Support questions v1",
  description: "Questions the helpdesk actually receives.",
  corpusGeneration: 3,
  corpusFingerprint: "abc123",
  corpusState: "current",
  caseCount: 10,
  annotatedCaseCount: 4,
  judgmentCount: 12,
  createdAt: null,
  updatedAt: null,
  ...over,
});

const fetchEvaluationSets = vi.fn(async () => ({
  items: [
    set(),
    set({
      id: "set-2",
      name: "Billing questions",
      caseCount: 6,
      annotatedCaseCount: 6,
      judgmentCount: 9,
    }),
  ],
  total: 2,
  limit: 25,
  offset: 0,
}));

vi.mock("../api/evaluation", () => ({
  fetchEvaluationSets: () => fetchEvaluationSets(),
  createEvaluationSet: vi.fn(),
  deleteEvaluationSet: vi.fn(),
  duplicateEvaluationSet: vi.fn(),
}));

vi.mock("../api/datasets", () => ({
  fetchAllDatasets: vi.fn(async () => [{ id: "ds-1", name: "Support docs" }]),
}));

const Location = () => {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
};

const renderPage = (initialEntry = "/evaluation") =>
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route
          path="evaluation"
          element={
            <>
              <EvaluationPage />
              <Location />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );

describe("EvaluationPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("offers the create form until a set is selected", async () => {
    renderPage();

    // Null selection means "create", exactly as on the other registry pages.
    expect(
      await screen.findByRole("heading", { name: "New evaluation set" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create set" })).toBeVisible();
  });

  it("shows the selected set's detail and records it in the URL", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByText("Billing questions"));

    expect(screen.getByTestId("location")).toHaveTextContent("?set=set-2");
    // The detail column replaces the create form with the set's actions.
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Billing questions" }),
      ).toBeInTheDocument(),
    );
    expect(
      screen.getByRole("link", { name: /Open & annotate/ }),
    ).toHaveAttribute("href", "/evaluation/set-2");
    expect(screen.queryByRole("button", { name: "Create set" })).toBeNull();
  });

  it("restores a set selection from the URL", async () => {
    renderPage("/evaluation?set=set-1");

    await waitFor(() =>
      expect(
        screen.getByRole("heading", { name: "Support questions v1" }),
      ).toBeInTheDocument(),
    );
    // The detail pane reports what the set is pinned to, not just its name.
    expect(screen.getByText("Bound dataset")).toBeInTheDocument();
    expect(screen.getByText("Preparation generation")).toBeInTheDocument();
    expect(screen.getByText("4/10 queries annotated")).toBeInTheDocument();
  });

  it("drops a selection that no longer resolves", async () => {
    renderPage("/evaluation?set=deleted-set");

    // A stale ?set= must not leave the detail column pointing at nothing.
    await waitFor(() =>
      expect(screen.getByTestId("location")).toHaveTextContent(""),
    );
    expect(
      screen.getByRole("heading", { name: "New evaluation set" }),
    ).toBeInTheDocument();
  });
});
