import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Crosshair } from "lucide-react";
import { ProjectionPoint } from "../../api/projection";
import { useElementSize } from "../../hooks/useElementSize";
import { cx } from "../ui";
import { formatTick, niceTicks } from "./axisTicks";

/** What drives a point's fill: its role in the search, or its source document. */
export type ColorBy = "role" | "document";

interface ScatterPlotProps {
  points: ProjectionPoint[];
  dimensions: 2 | 3;
  /**
   * Sizing for the plot's box. The plot fills whatever this gives it in both
   * directions, which is what lets one instance be a panel-sized chart and, a
   * click later, a full-screen one.
   */
  className?: string;
  highlighted: string | null;
  onHighlight: (chunkKey: string | null) => void;
  /** Axis naming from the algorithm: "PC" for PCA, "Dim" for the manifolds. */
  axisPrefix: string;
  /**
   * Whether tick *values* on the axes mean anything. PCA's axes are directions
   * in the original space, so a coordinate is a real measurement; a manifold
   * embedding's axes are whatever basis the optimiser landed in, and numbering
   * them would invite a reading the algorithm cannot support — so those get the
   * frame and the grid (which still show pan and zoom) without the numbers.
   */
  metricAxes: boolean;
  /** Per-axis footnote — PCA's explained variance. Indexed x, y, z. */
  axisNotes?: (string | null)[];
  colorBy: ColorBy;
  /** documentId -> fill. Documents outside this map fall back to `otherColor`. */
  documentColors: Record<string, string>;
  otherColor: string;
  /** When set, every point outside this document fades into the background. */
  isolatedDocument: string | null;
}

// Point styling by role. The query is the anchor the whole view exists to
// locate, results are what retrieval chose, and context is the population that
// makes those two readable — so the visual weight runs in exactly that order.
//
// Role also survives the "colour by document" mode, as size and ring: identity
// is never carried by colour alone, so a reader can still tell a hit from its
// neighbours when hue has been spent on something else.
//
// Canvas takes colour strings, not Tailwind classes, so the design tokens are
// read off the root element rather than hardcoded here — a token change in
// `index.css` must move the plot too.
const ROLE_STYLE = {
  query: { token: "--color-ink", radius: 6, alpha: 1 },
  result: { token: "--color-accent", radius: 4, alpha: 0.95 },
  context: { token: "--color-plot-context", radius: 2, alpha: 0.42 },
} as const;

const PALETTE_TOKENS = [
  "--color-ink",
  "--color-ink-dim",
  "--color-ink-muted",
  "--color-accent",
  "--color-line",
  "--color-line-strong",
  "--color-plot-context",
  "--color-surface-app",
] as const;

type Palette = Record<(typeof PALETTE_TOKENS)[number], string>;

const FALLBACK_PALETTE: Palette = {
  "--color-ink": "#e7eef5",
  "--color-ink-dim": "#9eb0bf",
  "--color-ink-muted": "#657c8d",
  "--color-accent": "#22c7d6",
  "--color-line": "#1d3342",
  "--color-line-strong": "#2a4a5d",
  "--color-plot-context": "#4a6f88",
  "--color-surface-app": "#07111c",
};

function readPalette(): Palette {
  if (typeof window === "undefined") return FALLBACK_PALETTE;
  const computed = getComputedStyle(document.documentElement);
  const palette = { ...FALLBACK_PALETTE };
  for (const token of PALETTE_TOKENS) {
    const value = computed.getPropertyValue(token).trim();
    if (value) palette[token] = value;
  }
  return palette;
}

interface Placed {
  point: ProjectionPoint;
  // Screen position in CSS pixels.
  sx: number;
  sy: number;
  // Camera-space depth; drives painter ordering and size falloff in 3D.
  depth: number;
  radius: number;
}

interface Camera {
  yaw: number;
  pitch: number;
  zoom: number;
  // Pan offset in CSS pixels, so dragging moves the cloud one-for-one.
  panX: number;
  panY: number;
}

const HOME: Camera = { yaw: 0.6, pitch: -0.35, zoom: 1, panX: 0, panY: 0 };

const ROTATE_SENSITIVITY = 0.008;

// Room for the axis furniture. 3D needs far less: its axes are the wireframe
// box, which lives inside the plot rather than along its edges.
const PADDING_2D = { left: 50, right: 16, top: 14, bottom: 34 };
const PADDING_3D = { left: 16, right: 16, top: 14, bottom: 16 };

// Edges of the unit cube, as index pairs into the 8 corners below. Drawn in 3D
// as the frame the cloud sits in — without it a rotating point cloud gives the
// eye nothing to fix orientation against.
const CUBE_CORNERS: [number, number, number][] = [
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
];
const CUBE_EDGES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 0],
  [4, 5], [5, 6], [6, 7], [7, 4],
  [0, 4], [1, 5], [2, 6], [3, 7],
];
// The three edges leaving the near-bottom-left corner double as the axes.
const AXIS_EDGES: { edge: [number, number]; axis: 0 | 1 | 2 }[] = [
  { edge: [0, 1], axis: 0 },
  { edge: [0, 3], axis: 1 },
  { edge: [0, 4], axis: 2 },
];

/**
 * Scatter plot of projected embedding vectors, in 2D or 3D.
 *
 * Canvas, not SVG: the dataset scope routinely plots a couple of thousand
 * points and 3D re-renders on every pointer move, which is thousands of DOM
 * nodes being restyled per frame if this were SVG.
 *
 * The 3D mode is a hand-rolled projection — rotate the point cloud by two
 * Euler angles, apply a weak perspective divide, then draw far-to-near so
 * nearer points occlude further ones. That is the whole of what a scatter plot
 * needs from 3D, and it avoids pulling a WebGL engine into the bundle for it.
 */
// Used only where the box has no measurable height of its own — a test
// environment with no layout, or a first paint before the observer has fired.
const FALLBACK_HEIGHT = 420;

const ScatterPlot: React.FC<ScatterPlotProps> = ({
  points,
  dimensions,
  className = "h-[26rem]",
  highlighted,
  onHighlight,
  axisPrefix,
  metricAxes,
  axisNotes,
  colorBy,
  documentColors,
  otherColor,
  isolatedDocument,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // The plot takes its dimensions from the box it was given rather than from a
  // prop, so a resize of the panel — or of the window, or the expand toggle —
  // reflows it without anything having to tell it a new number.
  const [containerRef, measured] = useElementSize<HTMLDivElement>();
  const size = useMemo(
    () => ({
      width: measured.width,
      height: measured.height || FALLBACK_HEIGHT,
    }),
    [measured],
  );
  const [camera, setCamera] = useState<Camera>(HOME);
  const [hovered, setHovered] = useState<Placed | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  // Resolved once: the tokens are static for the session (the app is dark-only).
  const palette = useMemo(readPalette, []);
  // Placed points from the last paint, reused for hit-testing so the pointer
  // and the pixels can never disagree about where a point is.
  const placedRef = useRef<Placed[]>([]);

  // A new layout is a new space; keeping the old camera would show a corner of
  // it at an angle chosen for different data.
  useEffect(() => {
    setCamera(HOME);
  }, [points, dimensions]);

  // Normalise the cloud into a unit box once per data change: the reducers
  // return coordinates on wildly different scales (PCA in embedding units,
  // t-SNE in tens), and the camera must not have to care which ran. The source
  // ranges are kept so the axes can be labelled in the algorithm's own units
  // rather than in the normalised ones nobody asked about.
  const { normalised, ranges } = useMemo(() => {
    if (points.length === 0) return { normalised: [], ranges: [] };
    const axes = [0, 1, 2].map((axis) => {
      const values = points.map((p) => [p.x, p.y, p.z][axis]);
      const min = Math.min(...values);
      const max = Math.max(...values);
      const span = max - min || 1;
      return { min, max, span };
    });
    return {
      ranges: axes,
      normalised: points.map((point) => ({
        point,
        // Centre on the origin so rotation spins the cloud rather than orbiting it.
        x: ((point.x - axes[0].min) / axes[0].span - 0.5) * 2,
        y: ((point.y - axes[1].min) / axes[1].span - 0.5) * 2,
        z: dimensions === 3 ? ((point.z - axes[2].min) / axes[2].span - 0.5) * 2 : 0,
      })),
    };
  }, [points, dimensions]);

  const axisTitle = useCallback(
    (axis: number) => {
      const name =
        axisPrefix === "PC" ? `${axisPrefix}${axis + 1}` : `${axisPrefix} ${axis + 1}`;
      const note = axisNotes?.[axis];
      return note ? `${name} · ${note}` : name;
    },
    [axisPrefix, axisNotes],
  );

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const ratio = window.devicePixelRatio || 1;
    canvas.width = size.width * ratio;
    canvas.height = size.height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, size.width, size.height);

    const pad = dimensions === 3 ? PADDING_3D : PADDING_2D;
    const plot = {
      left: pad.left,
      top: pad.top,
      right: size.width - pad.right,
      bottom: size.height - pad.bottom,
    };
    const width = plot.right - plot.left;
    const inner = plot.bottom - plot.top;
    if (width <= 0 || inner <= 0) return;

    const cx = plot.left + width / 2 + camera.panX;
    const cy = plot.top + inner / 2 + camera.panY;

    const cosYaw = Math.cos(camera.yaw);
    const sinYaw = Math.sin(camera.yaw);
    const cosPitch = Math.cos(camera.pitch);
    const sinPitch = Math.sin(camera.pitch);

    /** Rotate a normalised point into camera space, with the perspective divide. */
    const rotate = (x: number, y: number, z: number) => {
      // Yaw about Y, then pitch about X.
      const rx = x * cosYaw + z * sinYaw;
      const rz = -x * sinYaw + z * cosYaw;
      const ry = y * cosPitch - rz * sinPitch;
      const depth = y * sinPitch + rz * cosPitch;
      // Weak perspective: the camera sits far enough back that the divide reads
      // as depth cueing rather than distortion.
      const perspective = 3 / (3 - depth);
      return { x: rx * perspective, y: ry * perspective, depth, perspective };
    };

    // One isotropic scale, always — a scatter plot with different scales per
    // axis lies about every distance on it.
    //
    // In 3D the extent is measured off the *rotated* bounding box rather than
    // assumed: a corner of the unit cube swings out to ~2.6x the radius of a
    // point at the origin once rotation and the perspective divide are applied,
    // so a scale derived from the cloud alone would push the box (and its axis
    // labels) off the canvas at most angles.
    let scale: number;
    if (dimensions === 3) {
      let extentX = 0;
      let extentY = 0;
      for (const [x, y, z] of CUBE_CORNERS) {
        const corner = rotate(x, y, z);
        extentX = Math.max(extentX, Math.abs(corner.x));
        extentY = Math.max(extentY, Math.abs(corner.y));
      }
      // The margin leaves room for the axis labels, which sit past the corners.
      scale =
        Math.min(width / 2 / extentX, inner / 2 / extentY) * 0.88 * camera.zoom;
    } else {
      // Leave a margin so a point at the extreme of the cloud is not clipped in
      // half by the plot edge.
      scale = (Math.min(width, inner) / 2 - 8) * camera.zoom;
    }

    /** Normalised unit-box coordinates -> screen pixels. */
    const place = (x: number, y: number, z: number) => {
      if (dimensions !== 3) {
        return { sx: cx + x * scale, sy: cy - y * scale, depth: 0, perspective: 1 };
      }
      const rotated = rotate(x, y, z);
      return {
        sx: cx + rotated.x * scale,
        sy: cy - rotated.y * scale,
        depth: rotated.depth,
        perspective: rotated.perspective,
      };
    };

    ctx.font = "10px ui-monospace, monospace";

    if (dimensions === 3) {
      drawWireframe(ctx, place, palette, axisTitle);
    } else {
      drawAxes2D(ctx, {
        plot,
        cx,
        cy,
        scale,
        ranges,
        palette,
        metricAxes,
        axisTitle,
      });
    }

    const placed: Placed[] = normalised.map(({ point, x, y, z }) => {
      const { sx, sy, depth, perspective } = place(x, y, z);
      const style = ROLE_STYLE[point.kind];
      return {
        point,
        sx,
        sy,
        depth,
        radius: style.radius * (dimensions === 3 ? perspective : 1),
      };
    });

    // Painter's algorithm: furthest first, so nearer points draw over them.
    const ordered = [...placed].sort((a, b) => a.depth - b.depth);
    // Within equal depth, role order still matters — context must never paint
    // over the query.
    const byRole = [
      ...ordered.filter((p) => p.point.kind === "context"),
      ...ordered.filter((p) => p.point.kind === "result"),
      ...ordered.filter((p) => p.point.kind === "query"),
    ];

    // Clip so a panned or zoomed cloud stops at the axes instead of sprawling
    // across the tick labels.
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.left, plot.top, width, inner);
    ctx.clip();

    // Which of the top hits get a rank badge. They routinely land on top of
    // each other — that is the interesting case, not a rare one — and three
    // numbers overprinted in the same spot read as one meaningless glyph, so a
    // badge that would collide is dropped. Resolved in rank order rather than
    // paint order, so when two hits contend it is the better one that keeps its
    // number; hover still names the other.
    const badgeIds = new Set<string>();
    const placedBadges: { x1: number; y1: number; x2: number; y2: number }[] = [];
    for (const item of placed
      .filter((p) => p.point.rank !== null && p.point.rank < 5)
      .sort((a, b) => (a.point.rank ?? 0) - (b.point.rank ?? 0))) {
      const x = item.sx + item.radius + 3;
      const y = item.sy + 3;
      const box = {
        x1: x - 1,
        y1: y - 9,
        x2: x + ctx.measureText(`${(item.point.rank ?? 0) + 1}`).width + 1,
        y2: y + 2,
      };
      const clashes = placedBadges.some(
        (b) => box.x1 < b.x2 && box.x2 > b.x1 && box.y1 < b.y2 && box.y2 > b.y1,
      );
      if (!clashes) {
        placedBadges.push(box);
        badgeIds.add(item.point.id);
      }
    }

    for (const item of byRole) {
      const style = ROLE_STYLE[item.point.kind];
      const isActive =
        highlighted !== null &&
        (item.point.chunkId === highlighted || item.point.id === highlighted);
      const muted =
        (highlighted !== null && !isActive) ||
        (isolatedDocument !== null &&
          item.point.documentId !== isolatedDocument &&
          item.point.kind !== "query");
      const dimmed = muted && item.point.kind !== "query";

      const radius = isActive ? item.radius + 2 : item.radius;
      ctx.beginPath();
      ctx.arc(item.sx, item.sy, radius, 0, Math.PI * 2);
      ctx.globalAlpha = dimmed ? style.alpha * 0.18 : style.alpha;
      ctx.fillStyle = isActive
        ? palette["--color-ink"]
        : colorBy === "document" && item.point.kind !== "query"
          ? documentColors[item.point.documentId ?? ""] ?? otherColor
          : palette[style.token];
      ctx.fill();

      // A ring in the page background colour separates the marks that carry the
      // answer — the query and the hits — from the cloud they sit inside. It is
      // also what keeps role legible once colour has been reassigned to
      // documents.
      if (item.point.kind !== "context" || isActive) {
        ctx.globalAlpha = dimmed ? 0.25 : 1;
        ctx.strokeStyle = palette["--color-surface-app"];
        ctx.lineWidth = item.point.kind === "query" || isActive ? 1.5 : 1;
        ctx.stroke();
      }
      // Rank labels on the top handful of results — enough to connect the plot
      // to the table without turning the cloud into a wall of text.
      if (item.point.rank !== null && badgeIds.has(item.point.id)) {
        const text = `${item.point.rank + 1}`;
        ctx.globalAlpha = dimmed ? 0.3 : 0.9;
        ctx.textAlign = "left";
        ctx.textBaseline = "alphabetic";
        // A halo in the page background, so a badge sitting over the cloud
        // stays a number rather than becoming texture.
        ctx.strokeStyle = palette["--color-surface-app"];
        ctx.lineWidth = 2.5;
        ctx.strokeText(text, item.sx + item.radius + 3, item.sy + 3);
        ctx.fillStyle = palette["--color-ink-dim"];
        ctx.fillText(text, item.sx + item.radius + 3, item.sy + 3);
      }
    }
    ctx.restore();
    ctx.globalAlpha = 1;
    placedRef.current = placed;
  }, [
    normalised,
    ranges,
    dimensions,
    camera,
    size,
    highlighted,
    palette,
    colorBy,
    documentColors,
    otherColor,
    isolatedDocument,
    metricAxes,
    axisTitle,
  ]);

  useEffect(() => {
    draw();
  }, [draw]);

  const pick = (clientX: number, clientY: number): Placed | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    // Everything under the cursor, then resolved by what the user can actually
    // see: role first (the query and results are drawn over the cloud, so they
    // must also be picked over it), then depth — the nearest point wins, since
    // that is the one painted on top — and only then pixel distance.
    const ROLE_PRIORITY = { query: 2, result: 1, context: 0 } as const;
    let best: Placed | null = null;
    for (const item of placedRef.current) {
      const distance = Math.hypot(item.sx - x, item.sy - y);
      if (distance > item.radius + 6) continue;
      if (best === null) {
        best = item;
        continue;
      }
      const byRole =
        ROLE_PRIORITY[item.point.kind] - ROLE_PRIORITY[best.point.kind];
      if (byRole > 0) best = item;
      else if (byRole === 0 && item.depth > best.depth) best = item;
      else if (
        byRole === 0 &&
        item.depth === best.depth &&
        distance < Math.hypot(best.sx - x, best.sy - y)
      )
        best = item;
    }
    return best;
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current) {
      const dx = event.clientX - dragRef.current.x;
      const dy = event.clientY - dragRef.current.y;
      dragRef.current = { x: event.clientX, y: event.clientY };
      // 3D drags rotate, because that is the only way to resolve depth; 2D has
      // no depth to resolve, so the same gesture pans. Shift pans in 3D too.
      const pans = dimensions !== 3 || event.shiftKey;
      setCamera((prev) =>
        pans
          ? { ...prev, panX: prev.panX + dx, panY: prev.panY + dy }
          : {
              ...prev,
              yaw: prev.yaw + dx * ROTATE_SENSITIVITY,
              // Clamp pitch so the cloud can never flip past vertical, which is
              // disorienting and has no useful viewpoint beyond it.
              pitch: Math.max(
                -Math.PI / 2,
                Math.min(Math.PI / 2, prev.pitch + dy * ROTATE_SENSITIVITY),
              ),
            },
      );
      return;
    }
    const hit = pick(event.clientX, event.clientY);
    setHovered(hit);
    onHighlight(hit?.point.chunkId ?? null);
  };

  const moved =
    camera.zoom !== HOME.zoom ||
    camera.panX !== HOME.panX ||
    camera.panY !== HOME.panY ||
    (dimensions === 3 && (camera.yaw !== HOME.yaw || camera.pitch !== HOME.pitch));

  return (
    <div ref={containerRef} className={cx("relative w-full", className)}>
      {/* Absolute, so the canvas can never feed its own height back into the
          box being measured. */}
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full cursor-grab touch-none active:cursor-grabbing"
        onPointerDown={(event) => {
          dragRef.current = { x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerUp={(event) => {
          dragRef.current = null;
          event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => {
          dragRef.current = null;
          setHovered(null);
          onHighlight(null);
        }}
        onWheel={(event) => {
          // This plot sits above a scrollable Chunks section. Treating every
          // wheel gesture as zoom means simply scrolling down silently shrinks
          // the cloud to its minimum. Require an explicit modifier so normal
          // page scrolling never changes the chart's scale.
          if (!event.ctrlKey && !event.metaKey) return;
          event.preventDefault();
          setCamera((prev) => ({
            ...prev,
            zoom: Math.max(
              0.4,
              Math.min(12, prev.zoom * (event.deltaY < 0 ? 1.12 : 0.89)),
            ),
          }));
        }}
      />

      {hovered && (
        <div
          className="pointer-events-none absolute z-10 max-w-[320px] rounded-md border border-line bg-surface-raised px-2 py-1.5 shadow-lg"
          style={{
            // Flip the card to the other side of the cursor near the edges so
            // it never spills out of the panel.
            left: Math.min(hovered.sx + 12, Math.max(0, size.width - 332)),
            top: Math.min(hovered.sy + 12, Math.max(0, size.height - 110)),
          }}
        >
          <div className="mb-0.5 flex items-center gap-1.5 text-2xs text-ink-dim">
            <span className="uppercase">{hovered.point.kind}</span>
            {hovered.point.rank !== null && (
              <span className="font-mono">rank #{hovered.point.rank + 1}</span>
            )}
            {hovered.point.chunkIndex !== null && (
              <span className="font-mono">chunk #{hovered.point.chunkIndex}</span>
            )}
          </div>
          {/* Named on every point, not only in the legend: the legend can only
              hold a handful of documents, and hover is what answers "which one
              is this?" for the rest. */}
          {hovered.point.documentLabel && (
            <div className="mb-0.5 truncate text-2xs text-ink-muted">
              {hovered.point.documentLabel}
            </div>
          )}
          <div className="line-clamp-4 font-mono text-xs leading-4 text-ink/90">
            {hovered.point.label || hovered.point.chunkId || "—"}
          </div>
        </div>
      )}

      {moved && (
        <button
          type="button"
          onClick={() => setCamera(HOME)}
          className="absolute top-2 right-2 flex cursor-pointer items-center gap-1 rounded-md border border-line bg-surface-raised px-1.5 py-0.5 text-2xs text-ink-dim transition-colors hover:text-ink"
        >
          <Crosshair size={10} /> reset view
        </button>
      )}

      <div className="pointer-events-none absolute right-2 bottom-1 text-2xs text-ink-muted">
        {dimensions === 3
          ? "drag to rotate · shift-drag to pan · Ctrl/⌘-scroll to zoom"
          : "drag to pan · Ctrl/⌘-scroll to zoom"}
      </div>
    </div>
  );
};

/**
 * The 2D frame: a grid at round data values, ticks, and named axes.
 *
 * The grid is anchored to the *data*, not the canvas, so panning and zooming
 * move it — which is what tells the reader they have moved, and what keeps a
 * tick label attached to the coordinate it names.
 */
function drawAxes2D(
  ctx: CanvasRenderingContext2D,
  opts: {
    plot: { left: number; top: number; right: number; bottom: number };
    cx: number;
    cy: number;
    scale: number;
    ranges: { min: number; max: number; span: number }[];
    palette: Palette;
    metricAxes: boolean;
    axisTitle: (axis: number) => string;
  },
) {
  const { plot, cx, cy, scale, ranges, palette, metricAxes, axisTitle } = opts;
  if (ranges.length === 0) return;

  // Screen <-> data, in both directions: the ticks are chosen in data units and
  // then placed in pixels.
  const toScreenX = (v: number) =>
    cx + (((v - ranges[0].min) / ranges[0].span - 0.5) * 2) * scale;
  const toScreenY = (v: number) =>
    cy - (((v - ranges[1].min) / ranges[1].span - 0.5) * 2) * scale;
  const toDataX = (sx: number) =>
    ((sx - cx) / scale / 2 + 0.5) * ranges[0].span + ranges[0].min;
  const toDataY = (sy: number) =>
    ((cy - sy) / scale / 2 + 0.5) * ranges[1].span + ranges[1].min;

  const xTicks = niceTicks(toDataX(plot.left), toDataX(plot.right));
  const yTicks = niceTicks(toDataY(plot.bottom), toDataY(plot.top));
  const xStep = xTicks.length > 1 ? xTicks[1] - xTicks[0] : 1;
  const yStep = yTicks.length > 1 ? yTicks[1] - yTicks[0] : 1;

  // Grid first and recessive: it is a reading aid behind the data, never a
  // competitor to it.
  ctx.save();
  ctx.strokeStyle = palette["--color-line"];
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.55;
  ctx.beginPath();
  for (const tick of xTicks) {
    const sx = Math.round(toScreenX(tick)) + 0.5;
    if (sx < plot.left || sx > plot.right) continue;
    ctx.moveTo(sx, plot.top);
    ctx.lineTo(sx, plot.bottom);
  }
  for (const tick of yTicks) {
    const sy = Math.round(toScreenY(tick)) + 0.5;
    if (sy < plot.top || sy > plot.bottom) continue;
    ctx.moveTo(plot.left, sy);
    ctx.lineTo(plot.right, sy);
  }
  ctx.stroke();

  // The frame.
  ctx.globalAlpha = 1;
  ctx.strokeStyle = palette["--color-line-strong"];
  ctx.strokeRect(
    Math.round(plot.left) + 0.5,
    Math.round(plot.top) + 0.5,
    Math.round(plot.right - plot.left),
    Math.round(plot.bottom - plot.top),
  );

  ctx.fillStyle = palette["--color-ink-muted"];
  if (metricAxes) {
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const tick of xTicks) {
      const sx = toScreenX(tick);
      if (sx < plot.left || sx > plot.right) continue;
      ctx.fillText(formatTick(tick, xStep), sx, plot.bottom + 4);
    }
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (const tick of yTicks) {
      const sy = toScreenY(tick);
      if (sy < plot.top || sy > plot.bottom) continue;
      ctx.fillText(formatTick(tick, yStep), plot.left - 6, sy);
    }
  }

  // Axis names.
  ctx.fillStyle = palette["--color-ink-dim"];
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillText(axisTitle(0), (plot.left + plot.right) / 2, plot.bottom + 30);
  ctx.translate(12, (plot.top + plot.bottom) / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.textBaseline = "middle";
  ctx.fillText(axisTitle(1), 0, 0);
  ctx.restore();
}

/**
 * The 3D frame: a wireframe of the unit box the cloud was normalised into.
 *
 * A rotating point cloud with nothing around it gives the eye no fixed
 * reference, so a change of angle is indistinguishable from a change of data.
 * The box supplies that reference, and its three edges at the near corner are
 * the axes.
 */
function drawWireframe(
  ctx: CanvasRenderingContext2D,
  place: (
    x: number,
    y: number,
    z: number,
  ) => { sx: number; sy: number; depth: number; perspective: number },
  palette: Palette,
  axisTitle: (axis: number) => string,
) {
  const corners = CUBE_CORNERS.map(([x, y, z]) => place(x, y, z));

  ctx.save();
  ctx.strokeStyle = palette["--color-line"];
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.7;
  ctx.beginPath();
  for (const [a, b] of CUBE_EDGES) {
    ctx.moveTo(corners[a].sx, corners[a].sy);
    ctx.lineTo(corners[b].sx, corners[b].sy);
  }
  ctx.stroke();

  ctx.strokeStyle = palette["--color-line-strong"];
  ctx.fillStyle = palette["--color-ink-dim"];
  ctx.globalAlpha = 1;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const { edge, axis } of AXIS_EDGES) {
    const [a, b] = edge;
    ctx.beginPath();
    ctx.moveTo(corners[a].sx, corners[a].sy);
    ctx.lineTo(corners[b].sx, corners[b].sy);
    ctx.stroke();
    // Nudged past the far end so the label clears the box corner it names.
    const dx = corners[b].sx - corners[a].sx;
    const dy = corners[b].sy - corners[a].sy;
    const length = Math.hypot(dx, dy) || 1;
    ctx.fillText(
      axisTitle(axis),
      corners[b].sx + (dx / length) * 16,
      corners[b].sy + (dy / length) * 10,
    );
  }
  ctx.restore();
}

export default ScatterPlot;
