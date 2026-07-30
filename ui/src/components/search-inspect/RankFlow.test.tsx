import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import RankFlow from "./RankFlow";
import type { ChunkTrace } from "./trace";

vi.mock("../../hooks/useElementSize", () => ({
  useElementSize: () => [
    { current: null },
    { width: 400, height: 300 },
  ],
}));

const trace = (
  chunkKey: string,
  denseRank: number,
  finalRank: number,
): ChunkTrace => ({
  chunkKey,
  chunkId: chunkKey,
  documentId: null,
  sourceUrl: null,
  chunkIndex: null,
  chunkText: chunkKey,
  entries: {
    "retrieval-vector": { rank: denseRank, score: 1 },
    final: { rank: finalRank, score: 1 },
  },
  finalRank,
  bestRank: Math.min(denseRank, finalRank),
  foundByVector: true,
  foundByKeyword: false,
});

describe("RankFlow stage scales", () => {
  it("uses the full chart height for every stage's own ranking depth", () => {
    const { container } = render(
      <RankFlow
        traces={[
          trace("top", 0, 0),
          trace("middle", 1, 0),
          trace("bottom", 3, 1),
          trace("lower", 2, 0),
        ]}
        stages={["retrieval-vector", "final"]}
        highlighted={null}
        onHighlight={() => {}}
      />,
    );

    const visibleLines = [...container.querySelectorAll("polyline")].filter(
      (line) => line.getAttribute("stroke") !== "transparent",
    );
    const bottom = visibleLines.find((line) =>
      line.getAttribute("points")?.startsWith("8,292"),
    );

    // Dense rank 4/4 and Final rank 2/2 both land at the bottom, even though
    // the two stages contain different numbers of candidates.
    expect(bottom?.getAttribute("points")).toBe("8,292 380,292");
  });
});
