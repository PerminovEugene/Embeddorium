import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ComparisonTable from "./ComparisonTable";
import { CombinedHit, ComparisonView } from "./combine";

// One hit per (search, rank). `documents` controls how many distinct source
// documents the hits spread across, so the "By document" view can be given
// fewer groups than there are rows.
function makeHits(count: number, documents = count): CombinedHit[] {
  return Array.from({ length: count }, (_, i) => ({
    searchId: "search-1",
    searchName: "run one",
    colorIndex: 0,
    rank: i,
    score: 0.9,
    chunkKey: `chunk-${i}`,
    chunkText: `chunk text ${i}`,
    documentKey: `doc-${i % documents}`,
    documentId: `doc-${i % documents}`,
    sourceUrl: null,
  }));
}

const setup = (hits: CombinedHit[], view: ComparisonView = "chunks") =>
  render(<ComparisonTable hits={hits} view={view} />);

describe("ComparisonTable pagination", () => {
  it("shows only the first page of chunk rows", () => {
    setup(makeHits(120));
    expect(screen.getByText("1–50 of 120 chunks")).toBeInTheDocument();
    expect(screen.getByText("chunk text 49")).toBeInTheDocument();
    expect(screen.queryByText("chunk text 50")).not.toBeInTheDocument();
  });

  it("advances to the next page of chunk rows", async () => {
    const user = userEvent.setup();
    setup(makeHits(120));
    await user.click(screen.getByLabelText("Next page"));
    expect(screen.getByText("51–100 of 120 chunks")).toBeInTheDocument();
    expect(screen.getByText("chunk text 50")).toBeInTheDocument();
    expect(screen.queryByText("chunk text 49")).not.toBeInTheDocument();
  });

  it("counts documents, not chunks, in the by-document view", () => {
    // 120 hits spread over 3 documents: one page, three sections.
    setup(makeHits(120, 3), "documents");
    expect(screen.getByText("1–3 of 3 documents")).toBeInTheDocument();
  });

  it("counts ranks in the by-rank view", () => {
    setup(makeHits(60), "ranks");
    expect(screen.getByText("1–50 of 60 ranks")).toBeInTheDocument();
  });

  it("keeps a document section whole rather than splitting it across pages", async () => {
    const user = userEvent.setup();
    // 60 documents, one chunk each: the second page starts at document 50.
    setup(makeHits(60), "documents");
    await user.click(screen.getByLabelText("Next page"));
    expect(screen.getByText("51–60 of 60 documents")).toBeInTheDocument();
    expect(screen.getByText("chunk text 50")).toBeInTheDocument();
  });

  it("returns to the first page when the view changes", async () => {
    const user = userEvent.setup();
    const hits = makeHits(120);
    const { rerender } = setup(hits);
    await user.click(screen.getByLabelText("Next page"));
    expect(screen.getByText("51–100 of 120 chunks")).toBeInTheDocument();

    rerender(<ComparisonTable hits={hits} view="ranks" />);
    expect(screen.getByText("1–50 of 120 ranks")).toBeInTheDocument();
  });

  it("returns to the first page when the selection changes", async () => {
    const user = userEvent.setup();
    const { rerender } = setup(makeHits(120));
    await user.click(screen.getByLabelText("Next page"));
    expect(screen.getByText("51–100 of 120 chunks")).toBeInTheDocument();

    // A shorter result set must not strand the reader past its end.
    rerender(<ComparisonTable hits={makeHits(10)} view="chunks" />);
    expect(screen.getByText("1–10 of 10 chunks")).toBeInTheDocument();
    expect(screen.getByText("chunk text 0")).toBeInTheDocument();
  });

  it("renders no footer for searches with no stored results", () => {
    setup([]);
    expect(
      screen.getByText("The selected searches have no stored results."),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText("Next page")).not.toBeInTheDocument();
  });
});
