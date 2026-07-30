import { describe, expect, it } from "vitest";
import { ProjectionPoint } from "../../api/projection";
import { formatTick, niceTicks } from "./axisTicks";
import { buildDocumentLegend, DOCUMENT_COLORS } from "./documentPalette";

function point(overrides: Partial<ProjectionPoint>): ProjectionPoint {
  return {
    id: "p",
    kind: "context",
    x: 0,
    y: 0,
    z: 0,
    chunkId: null,
    documentId: null,
    documentLabel: null,
    chunkIndex: null,
    rank: null,
    score: null,
    label: "",
    ...overrides,
  };
}

const result = (documentId: string, rank: number) =>
  point({ kind: "result", documentId, documentLabel: `${documentId}.html`, rank });
const context = (documentId: string) =>
  point({ documentId, documentLabel: `${documentId}.html` });

describe("buildDocumentLegend", () => {
  it("hands slots to result documents in retrieval order", () => {
    const legend = buildDocumentLegend([
      point({ kind: "query" }),
      result("b", 0),
      result("a", 1),
      result("b", 2),
    ]);
    expect(legend.series.map((s) => s.documentId)).toEqual(["b", "a"]);
    expect(legend.series[0].color).toBe(DOCUMENT_COLORS[0]);
    expect(legend.series[0].points).toBe(2);
  });

  it("keeps a document's colour when the context around it changes", () => {
    // The whole point of keying on retrieval rank: raising the context cap or
    // switching scope must not repaint a document the reader already learned.
    const results = [result("b", 0), result("a", 1)];
    const tight = buildDocumentLegend(results);
    const wide = buildDocumentLegend([
      ...results,
      ...Array.from({ length: 50 }, () => context("a")),
      ...Array.from({ length: 5 }, () => context("z")),
    ]);
    expect(wide.colors.a).toBe(tight.colors.a);
    expect(wide.colors.b).toBe(tight.colors.b);
  });

  it("folds documents past the palette onto the neutral", () => {
    const legend = buildDocumentLegend(
      Array.from({ length: 7 }, (_, i) => result(`d${i}`, i)),
    );
    expect(legend.series).toHaveLength(DOCUMENT_COLORS.length);
    expect(legend.otherDocuments).toBe(3);
    expect(legend.otherPoints).toBe(3);
    expect(legend.colors.d5).toBeUndefined();
  });

  it("leaves context-only documents uncoloured", () => {
    // They are the background the hits are being read against; a hue would say
    // they are one of the answers.
    const legend = buildDocumentLegend([result("a", 0), context("b"), context("b")]);
    expect(legend.series.map((s) => s.documentId)).toEqual(["a"]);
    expect(legend.otherDocuments).toBe(1);
    expect(legend.otherPoints).toBe(2);
  });

  it("ignores the query, which belongs to no document", () => {
    const legend = buildDocumentLegend([point({ kind: "query" })]);
    expect(legend.series).toEqual([]);
    expect(legend.otherDocuments).toBe(0);
  });
});

describe("niceTicks", () => {
  it("steps in 1/2/5 times a power of ten", () => {
    expect(niceTicks(0, 10)).toEqual([0, 2, 4, 6, 8, 10]);
    expect(niceTicks(-1, 1)).toEqual([-1, -0.5, 0, 0.5, 1]);
  });

  it("covers the range without running past it", () => {
    const ticks = niceTicks(-0.37, 0.42);
    expect(ticks[0]).toBeGreaterThanOrEqual(-0.37);
    expect(ticks[ticks.length - 1]).toBeLessThanOrEqual(0.42 + 1e-9);
  });

  it("returns nothing for a degenerate or non-finite range", () => {
    // Reached when the plot is zoomed past the point where a grid means
    // anything; inventing ticks there would draw NaN coordinates.
    expect(niceTicks(1, 1)).toEqual([]);
    expect(niceTicks(5, 1)).toEqual([]);
    expect(niceTicks(-Infinity, Infinity)).toEqual([]);
    expect(niceTicks(NaN, 1)).toEqual([]);
  });
});

describe("formatTick", () => {
  it("takes its precision from the step, so a column of labels lines up", () => {
    expect(formatTick(0.5, 0.5)).toBe("0.5");
    expect(formatTick(1, 0.5)).toBe("1.0");
    expect(formatTick(12, 2)).toBe("12");
  });

  it("falls back to exponent notation at the extremes", () => {
    expect(formatTick(0, 1)).toBe("0");
    expect(formatTick(120000, 20000)).toBe("1.2e+5");
    expect(formatTick(0.0001, 0.0001)).toBe("1.0e-4");
  });
});
