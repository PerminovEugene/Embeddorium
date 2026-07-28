import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import IndexingPage from "./IndexingPage";

vi.mock("../api/ingestionPipelines", () => ({
  createIngestionPipelines: vi.fn(),
  deleteIngestionPipeline: vi.fn(),
  // The list is server-paged; a never-settling page keeps it in its loading
  // state for the tab-navigation assertions below.
  fetchIngestionPipelinePage: vi.fn(() => new Promise(() => undefined)),
  launchIngestionPipeline: vi.fn(),
}));

// The page needs every provider/dataset for its launch selectors, so it calls
// the collect-all-pages helpers rather than the paged endpoints.
vi.mock("../api/providers", () => ({
  fetchAllProviders: vi.fn(async () => []),
}));

vi.mock("../api/datasets", () => ({
  fetchAllDatasets: vi.fn(async () => []),
}));

vi.mock("../api/actorConfigs", () => ({
  fetchActorConfigs: vi.fn(async () => ({})),
}));

vi.mock(
  "../components/ingestion-pipelines/IngestionPipelineList",
  () => ({
    default: () => <div>Pipeline list</div>,
  }),
);

vi.mock(
  "../components/ingestion-pipelines/IngestionPipelineForm",
  () => ({
    default: () => <div>Pipeline form</div>,
  }),
);

vi.mock("../components/indexing/IndexingRunsTab", () => ({
  default: () => <div>Indexing runs content</div>,
}));

const Location = () => {
  const location = useLocation();
  return <output data-testid="location">{location.search}</output>;
};

const renderPage = (initialEntry = "/indexing") =>
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route
          path="indexing"
          element={
            <>
              <IndexingPage />
              <Location />
            </>
          }
        />
      </Routes>
    </MemoryRouter>,
  );

describe("IndexingPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows pipelines as the default indexing tab", () => {
    renderPage();

    expect(
      screen.getByRole("heading", { name: "Indexing" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Pipelines" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("Pipeline list")).toBeVisible();
    expect(screen.queryByText("Indexing runs content")).not.toBeInTheDocument();
  });

  it("opens indexing runs in the second URL-backed tab", async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole("tab", { name: "Indexing Runs" }));

    expect(
      screen.getByRole("tab", { name: "Indexing Runs" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Indexing runs content")).toBeVisible();
    expect(screen.getByTestId("location")).toHaveTextContent("?tab=runs");
  });

  it("restores the runs tab from the URL", () => {
    renderPage("/indexing?tab=runs");

    expect(
      screen.getByRole("tab", { name: "Indexing Runs" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Indexing runs content")).toBeVisible();
  });
});
