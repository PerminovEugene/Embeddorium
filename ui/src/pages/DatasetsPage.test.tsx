import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DatasetsPage from "./DatasetsPage";
import { Dataset, PreparationStatus } from "../components/datasets/types";

const dataset = (status: PreparationStatus): Dataset => ({
  id: "ds-1",
  name: "Docs",
  sourceType: "web",
  url: "https://example.test",
  preparationStatus: status,
  preparedAt: null,
  preparationGeneration: 0,
  corpusFingerprint: null,
  createdAt: null,
});

const page = (status: PreparationStatus) => ({
  items: [dataset(status)],
  total: 1,
  limit: 25,
  offset: 0,
});

const fetchDatasets = vi.fn(async () => page("preparing"));

vi.mock("../api/datasets", () => ({
  fetchDatasets: (...args: unknown[]) => fetchDatasets(...(args as [])),
  createDataset: vi.fn(),
  deleteDataset: vi.fn(),
}));

vi.mock("../api/actorConfigs", () => ({
  fetchActorConfigs: vi.fn(async () => ({})),
}));

// The registry is stubbed down to a selectable row: this suite is about the
// poll timer, not about list rendering.
vi.mock("../components/datasets/DatasetList", () => ({
  default: ({
    datasets,
    onSelect,
  }: {
    datasets: Dataset[];
    onSelect: (d: Dataset) => void;
  }) => (
    <div>
      {datasets.map((d) => (
        <button key={d.id} onClick={() => onSelect(d)}>
          select {d.name}
        </button>
      ))}
    </div>
  ),
}));

vi.mock("../components/datasets/DatasetForm", () => ({
  default: () => <div>Dataset form</div>,
}));

// Both tabs re-read on the token, so asserting on the token they are handed is
// the same as asserting they refresh.
vi.mock("../components/datasets/DatasetPreparationPanel", () => ({
  default: ({ refreshToken }: { refreshToken?: string | null }) => (
    <div>preparation token {refreshToken}</div>
  ),
}));

vi.mock("../components/datasets/DatasetPreparationResults", () => ({
  default: ({ refreshToken }: { refreshToken?: string | null }) => (
    <div>results token {refreshToken}</div>
  ),
}));

vi.mock("../components/datasets/DatasetArtifactViewer", () => ({
  default: () => <div>Artifacts</div>,
}));

const POLL_MS = 5_000;

// One poll window: fire the interval and let the refresh it triggers settle.
const tick = (windows = 1) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(POLL_MS * windows);
  });

describe("DatasetsPage polling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchDatasets.mockResolvedValue(page("preparing"));
    // `shouldAdvanceTime` keeps the real clock moving under the fake one, so
    // Testing Library's own waitFor/findBy polling still resolves.
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("re-fetches the registry while a dataset is preparing", async () => {
    render(<DatasetsPage />);

    await waitFor(() => expect(fetchDatasets).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("live")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toBeInTheDocument();

    await tick();
    expect(fetchDatasets).toHaveBeenCalledTimes(2);

    await tick();
    expect(fetchDatasets).toHaveBeenCalledTimes(3);
  });

  it("stops polling once preparation reaches a terminal state", async () => {
    render(<DatasetsPage />);
    await waitFor(() => expect(fetchDatasets).toHaveBeenCalledTimes(1));

    fetchDatasets.mockResolvedValue(page("prepared"));
    await tick();
    expect(fetchDatasets).toHaveBeenCalledTimes(2);

    // Nothing can change on its own any more, so the timer is gone.
    await tick(3);
    expect(fetchDatasets).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.queryByText("live")).not.toBeInTheDocument();
  });

  it("drives the preparation and results tabs from the same timer", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<DatasetsPage />);

    await user.click(await screen.findByRole("button", { name: "select Docs" }));
    await user.click(screen.getByRole("tab", { name: /^Preparation$/ }));

    const first = Number(
      (await screen.findByText(/preparation token poll:/)).textContent?.replace(
        /\D/g,
        "",
      ),
    );
    expect(first).toBeGreaterThan(0);

    await tick();
    await screen.findByText(`preparation token poll:${first + 1}`);

    await user.click(screen.getByRole("tab", { name: /Preparation results/ }));
    await screen.findByText(`results token poll:${first + 1}`);
  });

  it("signals the open tab once more when preparation settles", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<DatasetsPage />);

    await user.click(await screen.findByRole("button", { name: "select Docs" }));
    await user.click(screen.getByRole("tab", { name: /Preparation results/ }));
    await screen.findByText(/results token poll:/);

    // The last poll of a run can race the worker's final source, so the tab
    // gets one more refresh on the terminal state.
    fetchDatasets.mockResolvedValue(page("prepared_with_errors"));
    await tick();
    await screen.findByText("results token settled:prepared_with_errors:0");
  });

  it("leaves an idle dataset's tabs alone", async () => {
    fetchDatasets.mockResolvedValue(page("prepared"));
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<DatasetsPage />);

    await user.click(await screen.findByRole("button", { name: "select Docs" }));
    await user.click(screen.getByRole("tab", { name: /Preparation results/ }));

    // A token that never changes is a tab that never re-fetches.
    const settled = await screen.findByText("results token settled:prepared:0");
    await tick(3);
    expect(settled).toBeInTheDocument();
  });
});
