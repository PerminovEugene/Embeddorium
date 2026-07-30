import { act, fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectionPoint } from "../../api/projection";
import ScatterPlot from "./ScatterPlot";

/**
 * The plot paints to a canvas, so nothing it draws is in the DOM to assert on.
 * These tests give it a recording 2D context instead and read back the calls —
 * which is the only way to check the parts that are pure geometry: that the
 * axes exist at all, that no coordinate is NaN, and that the frame lands inside
 * the canvas rather than off the edge of it.
 */

interface Call {
  op: string;
  args: unknown[];
  /** The fill colour in force when the call was made. */
  fillStyle: string;
}

const WIDTH = 600;
const HEIGHT = 400;

function recordingContext(calls: Call[]) {
  // Styles are plain properties on a real context, so the only way to learn
  // which colour a given fill used is to sample them as each call goes by.
  const style = { fillStyle: "" };
  const record =
    (op: string) =>
    (...args: unknown[]) => {
      calls.push({ op, args, fillStyle: style.fillStyle });
    };
  return {
    canvas: { width: WIDTH, height: HEIGHT },
    setTransform: record("setTransform"),
    clearRect: record("clearRect"),
    beginPath: record("beginPath"),
    closePath: record("closePath"),
    moveTo: record("moveTo"),
    lineTo: record("lineTo"),
    arc: record("arc"),
    rect: record("rect"),
    fill: record("fill"),
    stroke: record("stroke"),
    strokeRect: record("strokeRect"),
    fillText: record("fillText"),
    strokeText: record("strokeText"),
    clip: record("clip"),
    save: record("save"),
    restore: record("restore"),
    translate: record("translate"),
    rotate: record("rotate"),
    measureText: () => ({ width: 10 }),
    font: "",
    get fillStyle() {
      return style.fillStyle;
    },
    set fillStyle(value: string) {
      style.fillStyle = value;
    },
    strokeStyle: "",
    lineWidth: 1,
    globalAlpha: 1,
    textAlign: "left",
    textBaseline: "alphabetic",
  };
}

/** Mount the plot at a fixed size and return everything it drew. */
function paint(props: Partial<React.ComponentProps<typeof ScatterPlot>> = {}) {
  const calls: Call[] = [];
  const context = recordingContext(calls);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );

  let observer: ResizeObserverCallback | null = null;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: ResizeObserverCallback) {
        observer = callback;
      }
      observe() {}
      disconnect() {}
    },
  );

  const view = render(
    <ScatterPlot
      points={POINTS}
      dimensions={2}
      highlighted={null}
      onHighlight={() => {}}
      axisPrefix="PC"
      metricAxes
      colorBy="role"
      documentColors={{}}
      otherColor="#4a6f88"
      isolatedDocument={null}
      {...props}
    />,
  );

  // The plot sizes itself from a ResizeObserver — in both directions, since the
  // box it is given is what decides how big it is — so nothing is drawn until
  // one fires; jsdom never measures layout, so drive it by hand.
  act(() => {
    observer?.(
      [
        {
          contentRect: { width: WIDTH, height: HEIGHT },
        } as unknown as ResizeObserverEntry,
      ],
      {} as ResizeObserver,
    );
  });
  return { calls, context, view };
}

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

const POINTS: ProjectionPoint[] = [
  point({ id: "q", kind: "query", x: 0.5, y: 0.25 }),
  point({ id: "r1", kind: "result", x: 1.5, y: 2.0, rank: 0, chunkId: "c1", documentId: "d1" }),
  point({ id: "r2", kind: "result", x: -1.0, y: -1.5, rank: 1, chunkId: "c2", documentId: "d2" }),
  point({ id: "c1", x: 0.9, y: -0.4, chunkId: "c3", documentId: "d1" }),
  point({ id: "c2", x: -2.0, y: 1.1, chunkId: "c4", documentId: "d3" }),
];

const texts = (calls: Call[]) =>
  calls.filter((c) => c.op === "fillText").map((c) => String(c.args[0]));

const finite = (calls: Call[], ops: string[]) =>
  calls
    .filter((c) => ops.includes(c.op))
    .every((c) => c.args.every((a) => typeof a !== "number" || Number.isFinite(a)));

describe("ScatterPlot", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("draws a labelled, gridded frame in 2D", () => {
    const { calls } = paint();

    // The frame itself.
    const frames = calls.filter((c) => c.op === "strokeRect");
    expect(frames).toHaveLength(1);
    const [left, top, width, height] = frames[0].args as number[];
    expect(left).toBeGreaterThan(0);
    expect(top).toBeGreaterThan(0);
    expect(left + width).toBeLessThanOrEqual(WIDTH);
    expect(top + height).toBeLessThanOrEqual(HEIGHT);

    // A grid behind it: gridlines are the only moveTo/lineTo pairs in 2D.
    expect(calls.filter((c) => c.op === "lineTo").length).toBeGreaterThan(4);

    // Both axes are named, using the algorithm's own prefix.
    expect(texts(calls)).toContain("PC1");
    expect(texts(calls)).toContain("PC2");
  });

  it("labels ticks in the algorithm's units, not normalised ones", () => {
    const { calls } = paint();
    const labels = texts(calls);
    // The x data spans -2..1.5, so a tick at 1 must exist and none may sit far
    // outside the data range — that would mean the ticks were computed against
    // the normalised unit box instead of the real coordinates.
    const numeric = labels
      .map(Number)
      .filter((n) => Number.isFinite(n));
    expect(numeric).toContain(1);
    expect(Math.max(...numeric)).toBeLessThanOrEqual(3);
    expect(Math.min(...numeric)).toBeGreaterThanOrEqual(-3);
  });

  it("omits tick numbers when the axes carry no units", () => {
    const { calls } = paint({ metricAxes: false, axisPrefix: "Dim" });
    const labels = texts(calls);
    // Axis names stay — the frame is still orientation — but nothing numeric,
    // because a coordinate on a manifold embedding measures nothing.
    expect(labels).toContain("Dim 1");
    expect(labels.filter((l) => Number.isFinite(Number(l)))).toEqual(["1", "2"]);
    // "1"/"2" above are the rank badges on the two results, not tick values.
    expect(calls.filter((c) => c.op === "strokeRect")).toHaveLength(1);
  });

  it("appends the per-axis note to the axis name", () => {
    const { calls } = paint({ axisNotes: ["18.9%", "10.9%"] });
    expect(texts(calls)).toContain("PC1 · 18.9%");
  });

  it("leaves ordinary page scrolling alone and zooms only with a modifier", () => {
    const { view } = paint();
    const canvas = view.container.querySelector("canvas");
    expect(canvas).not.toBeNull();

    fireEvent.wheel(canvas!, { deltaY: 100 });
    expect(
      view.queryByRole("button", { name: "reset view" }),
    ).not.toBeInTheDocument();

    fireEvent.wheel(canvas!, { deltaY: 100, ctrlKey: true });
    expect(
      view.getByRole("button", { name: "reset view" }),
    ).toBeInTheDocument();
  });

  it("draws a wireframe box with three named axes in 3D", () => {
    const { calls } = paint({ dimensions: 3 });
    const labels = texts(calls);
    expect(labels).toContain("PC1");
    expect(labels).toContain("PC2");
    expect(labels).toContain("PC3");
    // 12 cube edges plus 3 axis edges, each a moveTo/lineTo pair.
    expect(calls.filter((c) => c.op === "lineTo").length).toBeGreaterThanOrEqual(15);
    // No 2D frame in 3D — the box is the frame.
    expect(calls.filter((c) => c.op === "strokeRect")).toHaveLength(0);
  });

  it("never emits a non-finite coordinate", () => {
    for (const props of [
      {},
      { dimensions: 3 as const },
      { points: [point({ id: "only", kind: "query" as const })] },
      { points: [] },
    ]) {
      const { calls } = paint(props);
      expect(finite(calls, ["arc", "moveTo", "lineTo", "fillText", "strokeRect"])).toBe(
        true,
      );
    }
  });

  it("colours points by document, folding uncoloured ones onto the neutral", () => {
    const { calls } = paint({
      colorBy: "document",
      documentColors: { d1: "#3987e5", d2: "#c98500" },
    });
    const fills = new Set(
      calls.filter((c) => c.op === "fill").map((c) => c.fillStyle),
    );
    expect(fills).toContain("#3987e5");
    expect(fills).toContain("#c98500");
    // d3 has no slot, so it takes the neutral rather than an invented hue.
    expect(fills).toContain("#4a6f88");
  });

  it("keeps the query on its own colour whatever the mode", () => {
    const roleFills = new Set(
      paint()
        .calls.filter((c) => c.op === "fill")
        .map((c) => c.fillStyle),
    );
    const documentFills = new Set(
      paint({ colorBy: "document", documentColors: { d1: "#3987e5" } })
        .calls.filter((c) => c.op === "fill")
        .map((c) => c.fillStyle),
    );
    // The ink token: the anchor keeps its identity even once hue has been spent
    // on documents, which is what makes the two modes comparable.
    expect(roleFills).toContain("#e7eef5");
    expect(documentFills).toContain("#e7eef5");
  });
});
