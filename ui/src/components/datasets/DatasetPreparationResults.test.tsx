import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DatasetPreparationResults from "./DatasetPreparationResults";
import { DatasetSourceArtifactPage } from "../../api/datasetArtifacts";

const fetchDatasetSourceArtifacts = vi.fn();

vi.mock("../../api/datasetArtifacts", () => ({
  fetchDatasetSourceArtifacts: (...args: unknown[]) =>
    fetchDatasetSourceArtifacts(...(args as [])),
}));

const artifactPage = (urls: string[]): DatasetSourceArtifactPage => ({
  items: urls.map((url, i) => ({
    id: `a-${i}`,
    sourceUrl: url,
    normalizedUrl: url,
    finalUrl: null,
    contentType: null,
    status: "parsed",
    outcome: "prepared" as const,
    detail: null,
    documentId: null,
    rawArtifact: null,
    parsedArtifact: null,
  })),
  total: urls.length,
  limit: 50,
  offset: 0,
  outcomeCounts: {
    prepared: urls.length,
    filtered_out: 0,
    skipped: 0,
    failed: 0,
    in_progress: 0,
  },
});

describe("DatasetPreparationResults refresh token", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fetchDatasetSourceArtifacts.mockResolvedValue(artifactPage(["a.html"]));
  });

  it("re-reads the page each time the token changes", async () => {
    const { rerender } = render(
      <DatasetPreparationResults datasetId="ds-1" refreshToken="poll:1" />,
    );

    // Mounting fetches once; the token it arrived with is not a change.
    await waitFor(() =>
      expect(fetchDatasetSourceArtifacts).toHaveBeenCalledTimes(1),
    );

    fetchDatasetSourceArtifacts.mockResolvedValue(
      artifactPage(["a.html", "b.html"]),
    );
    rerender(
      <DatasetPreparationResults datasetId="ds-1" refreshToken="poll:2" />,
    );

    expect(await screen.findByText("b.html")).toBeInTheDocument();
    expect(fetchDatasetSourceArtifacts).toHaveBeenCalledTimes(2);
    // The rows it already had stayed on screen through the refresh.
    expect(screen.getByText("a.html")).toBeInTheDocument();
  });

  it("does not re-read while the token holds still", async () => {
    const { rerender } = render(
      <DatasetPreparationResults datasetId="ds-1" refreshToken="settled:prepared:1" />,
    );
    await waitFor(() =>
      expect(fetchDatasetSourceArtifacts).toHaveBeenCalledTimes(1),
    );

    rerender(
      <DatasetPreparationResults datasetId="ds-1" refreshToken="settled:prepared:1" />,
    );
    rerender(
      <DatasetPreparationResults datasetId="ds-1" refreshToken="settled:prepared:1" />,
    );

    expect(fetchDatasetSourceArtifacts).toHaveBeenCalledTimes(1);
  });
});
