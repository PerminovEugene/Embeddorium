import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { fetchDatasetArtifactContent } from "../../api/datasetArtifacts";
import { useDatasetArtifacts } from "../../hooks/useDatasetArtifacts";
import DatasetArtifactViewer, { PAGE_SIZE } from "./DatasetArtifactViewer";

vi.mock("../../api/datasetArtifacts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../api/datasetArtifacts")>();
  return {
    ...actual,
    fetchDatasetArtifactContent: vi.fn(),
  };
});

vi.mock("../../hooks/useDatasetArtifacts", () => ({
  useDatasetArtifacts: vi.fn(),
}));

const mockArtifacts = vi.mocked(useDatasetArtifacts);
const mockContent = vi.mocked(fetchDatasetArtifactContent);

const SOURCE = {
  id: "target-1",
  sourceUrl: "https://example.com/source.xml",
  normalizedUrl: "https://example.com/source.xml",
  finalUrl: "https://example.com/source.xml",
  contentType: "application/xml",
  status: "processed",
  outcome: "prepared" as const,
  detail: null,
  documentId: "document-1",
  rawArtifact: {
    kind: "raw" as const,
    path: "dataset/raw/target-1/content.xml",
    resolvedPath: "/tmp/datasets/dataset/raw/target-1/content.xml",
  },
  parsedArtifact: {
    kind: "parsed" as const,
    path: "dataset/parsed/target-1/content.txt",
    resolvedPath: "/tmp/datasets/dataset/parsed/target-1/content.txt",
  },
};

beforeEach(() => {
  mockArtifacts.mockReturnValue({
    items: [SOURCE],
    setItems: vi.fn(),
    total: 1,
    loading: false,
    error: null,
    reload: vi.fn(),
    query: "",
    setQuery: vi.fn(),
    sort: "url",
    dir: "asc",
    toggleSort: vi.fn(),
    limit: 50,
    setLimit: vi.fn(),
    offset: 0,
    setOffset: vi.fn(),
    outcome: "all",
    setOutcome: vi.fn(),
    counts: {
      prepared: 1,
      filtered_out: 0,
      skipped: 0,
      failed: 0,
      in_progress: 0,
    },
    sourceCount: 1,
  });
  mockContent.mockImplementation(async (_datasetId, _targetId, kind) => ({
    id: SOURCE.id,
    sourceUrl: SOURCE.sourceUrl,
    kind,
    artifact: kind === "parsed" ? SOURCE.parsedArtifact : SOURCE.rawArtifact,
    content: kind === "parsed" ? "PARSED SOURCE" : "RAW SOURCE",
    start: 0,
    end: 13,
    length: 13,
    truncated: false,
  }));
});

describe("DatasetArtifactViewer", () => {
  it("shows the parsed artifact by default and switches to the raw source", async () => {
    const user = userEvent.setup();
    render(<DatasetArtifactViewer datasetId="dataset" />);

    expect(await screen.findByText("PARSED SOURCE")).toBeInTheDocument();
    expect(
      screen.getByText(SOURCE.parsedArtifact.resolvedPath),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("switch"));

    expect(await screen.findByText("RAW SOURCE")).toBeInTheDocument();
    expect(mockContent).toHaveBeenLastCalledWith("dataset", SOURCE.id, "raw", {
      start: 0,
      end: PAGE_SIZE,
    });
    expect(screen.getByText(SOURCE.rawArtifact.resolvedPath)).toBeInTheDocument();
  });

  it("pages through an artifact longer than one window", async () => {
    const user = userEvent.setup();
    const length = PAGE_SIZE + 500;
    mockContent.mockImplementation(async (_datasetId, _targetId, kind, win) => {
      const start = win?.start ?? 0;
      const end = Math.min(start + PAGE_SIZE, length);
      return {
        id: SOURCE.id,
        sourceUrl: SOURCE.sourceUrl,
        kind,
        artifact: SOURCE.parsedArtifact,
        content: start === 0 ? "FIRST PAGE" : "SECOND PAGE",
        start,
        end,
        length,
        truncated: false,
      };
    });

    render(<DatasetArtifactViewer datasetId="dataset" />);

    expect(await screen.findByText("FIRST PAGE")).toBeInTheDocument();
    expect(screen.getByText(/page 1 of 2/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(await screen.findByText("SECOND PAGE")).toBeInTheDocument();
    expect(mockContent).toHaveBeenLastCalledWith(
      "dataset",
      SOURCE.id,
      "parsed",
      { start: PAGE_SIZE, end: PAGE_SIZE * 2 },
    );
    expect(screen.getByText(/page 2 of 2/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Previous" }));

    expect(await screen.findByText("FIRST PAGE")).toBeInTheDocument();
  });

  it("hides the pager for an artifact that fits in one window", async () => {
    render(<DatasetArtifactViewer datasetId="dataset" />);

    expect(await screen.findByText("PARSED SOURCE")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });
});
