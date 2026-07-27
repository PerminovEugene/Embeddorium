import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProjectionPoint } from "../../api/projection";

interface ScatterPlotProps {
  points: ProjectionPoint[];
  dimensions: 2 | 3;
  height?: number;
  highlighted: string | null;
  onHighlight: (chunkKey: string | null) => void;
}

// Point styling by role. The query is the anchor the whole view exists to
// locate, results are what retrieval chose, and context is the population that
// makes those two readable — so the visual weight runs in exactly that order.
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
  "--color-accent",
  "--color-plot-context",
  "--color-surface-app",
] as const;

type Palette = Record<(typeof PALETTE_TOKENS)[number], string>;

const FALLBACK_PALETTE: Palette = {
  "--color-ink": "#e7eef5",
  "--color-ink-dim": "#9eb0bf",
  "--color-accent": "#22c7d6",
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

const ROTATE_SENSITIVITY = 0.008;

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
const ScatterPlot: React.FC<ScatterPlotProps> = ({
  points,
  dimensions,
  height = 420,
  highlighted,
  onHighlight,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height });
  const [rotation, setRotation] = useState({ yaw: 0.6, pitch: -0.35 });
  const [zoom, setZoom] = useState(1);
  const [hovered, setHovered] = useState<Placed | null>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  // Resolved once: the tokens are static for the session (the app is dark-only).
  const palette = useMemo(readPalette, []);
  // Placed points from the last paint, reused for hit-testing so the pointer
  // and the pixels can never disagree about where a point is.
  const placedRef = useRef<Placed[]>([]);

  // Track the container width so the plot fills the panel and reflows with it.
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [height]);

  // Normalise the cloud into a unit box once per data change: the reducers
  // return coordinates on wildly different scales (PCA in embedding units,
  // t-SNE in tens), and the camera must not have to care which ran.
  const normalised = useMemo(() => {
    if (points.length === 0) return [];
    const axes = [0, 1, 2].map((axis) => {
      const values = points.map((p) => [p.x, p.y, p.z][axis]);
      const min = Math.min(...values);
      const max = Math.max(...values);
      const span = max - min || 1;
      return { min, span };
    });
    return points.map((point) => ({
      point,
      // Centre on the origin so rotation spins the cloud rather than orbiting it.
      x: ((point.x - axes[0].min) / axes[0].span - 0.5) * 2,
      y: ((point.y - axes[1].min) / axes[1].span - 0.5) * 2,
      z: dimensions === 3 ? ((point.z - axes[2].min) / axes[2].span - 0.5) * 2 : 0,
    }));
  }, [points, dimensions]);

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

    const cx = size.width / 2;
    const cy = size.height / 2;
    // Leave a margin so a point at the extreme of the cloud is not clipped in
    // half by the canvas edge.
    const scale = (Math.min(size.width, size.height) / 2 - 24) * zoom;

    const cosYaw = Math.cos(rotation.yaw);
    const sinYaw = Math.sin(rotation.yaw);
    const cosPitch = Math.cos(rotation.pitch);
    const sinPitch = Math.sin(rotation.pitch);

    const placed: Placed[] = normalised.map(({ point, x, y, z }) => {
      let px = x;
      let py = y;
      let pz = z;
      if (dimensions === 3) {
        // Yaw about Y, then pitch about X.
        const rx = x * cosYaw + z * sinYaw;
        const rz = -x * sinYaw + z * cosYaw;
        const ry = y * cosPitch - rz * sinPitch;
        pz = y * sinPitch + rz * cosPitch;
        px = rx;
        py = ry;
      }
      // Weak perspective: the camera sits far enough back that the divide reads
      // as depth cueing rather than distortion.
      const perspective = dimensions === 3 ? 3 / (3 - pz) : 1;
      const style = ROLE_STYLE[point.kind];
      return {
        point,
        sx: cx + px * scale * perspective,
        sy: cy - py * scale * perspective,
        depth: pz,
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

    for (const item of byRole) {
      const style = ROLE_STYLE[item.point.kind];
      const isActive =
        highlighted !== null &&
        (item.point.chunkId === highlighted || item.point.id === highlighted);
      const dimmed = highlighted !== null && !isActive && item.point.kind !== "query";

      ctx.beginPath();
      ctx.arc(item.sx, item.sy, isActive ? item.radius + 2 : item.radius, 0, Math.PI * 2);
      ctx.globalAlpha = dimmed ? style.alpha * 0.25 : style.alpha;
      ctx.fillStyle = isActive
        ? palette["--color-ink"]
        : palette[style.token];
      ctx.fill();

      // A ring in the page background colour separates the anchor (and whatever
      // is highlighted) from the cloud it may be sitting inside.
      if (item.point.kind === "query" || isActive) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = palette["--color-surface-app"];
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      // Rank labels on the top handful of results — enough to connect the plot
      // to the table without turning the cloud into a wall of text.
      if (item.point.rank !== null && item.point.rank < 5) {
        ctx.globalAlpha = dimmed ? 0.3 : 0.9;
        ctx.fillStyle = palette["--color-ink-dim"];
        ctx.font = "10px ui-monospace, monospace";
        ctx.fillText(`${item.point.rank + 1}`, item.sx + item.radius + 3, item.sy + 3);
      }
    }
    ctx.globalAlpha = 1;
    placedRef.current = placed;
  }, [normalised, dimensions, rotation, zoom, size, highlighted, palette]);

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
      setRotation((prev) => ({
        yaw: prev.yaw + dx * ROTATE_SENSITIVITY,
        // Clamp pitch so the cloud can never flip past vertical, which is
        // disorienting and has no useful viewpoint beyond it.
        pitch: Math.max(
          -Math.PI / 2,
          Math.min(Math.PI / 2, prev.pitch + dy * ROTATE_SENSITIVITY),
        ),
      }));
      return;
    }
    const hit = pick(event.clientX, event.clientY);
    setHovered(hit);
    onHighlight(hit?.point.chunkId ?? null);
  };

  const canRotate = dimensions === 3;

  return (
    <div ref={containerRef} className="relative w-full">
      <canvas
        ref={canvasRef}
        style={{ width: "100%", height: `${size.height}px` }}
        className={
          canRotate
            ? "cursor-grab touch-none active:cursor-grabbing"
            : "cursor-crosshair touch-none"
        }
        onPointerDown={(event) => {
          if (!canRotate) return;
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
          setZoom((prev) =>
            Math.max(0.4, Math.min(6, prev * (event.deltaY < 0 ? 1.12 : 0.89))),
          );
        }}
      />

      {hovered && (
        <div
          className="pointer-events-none absolute z-10 max-w-[320px] rounded-md border border-line bg-surface-raised px-2 py-1.5 shadow-lg"
          style={{
            // Flip the card to the other side of the cursor near the edges so
            // it never spills out of the panel.
            left: Math.min(hovered.sx + 12, Math.max(0, size.width - 332)),
            top: Math.min(hovered.sy + 12, Math.max(0, size.height - 90)),
          }}
        >
          <div className="mb-0.5 flex items-center gap-1.5 text-[10px] text-ink-dim">
            <span className="uppercase">{hovered.point.kind}</span>
            {hovered.point.rank !== null && (
              <span className="font-mono">rank #{hovered.point.rank + 1}</span>
            )}
            {hovered.point.chunkIndex !== null && (
              <span className="font-mono">chunk #{hovered.point.chunkIndex}</span>
            )}
          </div>
          <div className="line-clamp-4 font-mono text-[11px] leading-4 text-ink/90">
            {hovered.point.label || hovered.point.chunkId || "—"}
          </div>
        </div>
      )}

      <div className="pointer-events-none absolute right-2 bottom-2 text-[10px] text-ink-muted">
        {canRotate ? "drag to rotate · scroll to zoom" : "scroll to zoom"}
      </div>
    </div>
  );
};

export default ScatterPlot;
