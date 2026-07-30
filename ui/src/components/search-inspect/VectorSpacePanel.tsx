import React, { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Play, RotateCw } from "lucide-react";
import { ProjectionScope } from "../../api/projection";
import { SearchDetail } from "../../api/searches";
import { useProjection, useProjectionAlgorithms } from "../../hooks/useProjection";
import {
  Button,
  EmptyState,
  ErrorBanner,
  ExpandRegion,
  ExpandToggle,
  NumberInput,
  Panel,
  PanelHeader,
  Select,
  cx,
} from "../ui";
import ScatterPlot, { ColorBy } from "./ScatterPlot";
import {
  buildDocumentLegend,
  OTHER_DOCUMENT_COLOR,
} from "./documentPalette";

interface VectorSpacePanelProps {
  detail: SearchDetail;
  highlighted: string | null;
  onHighlight: (chunkKey: string | null) => void;
  // Removes the panel chrome when this view is one half of a shared section.
  embedded?: boolean;
}

const SCOPES: { value: ProjectionScope; label: string; hint: string }[] = [
  {
    value: "results",
    label: "Query + results",
    hint: "Only the query and the chunks it returned — how the hits relate to each other and to the question.",
  },
  {
    value: "documents",
    label: "Result documents",
    hint: "Every chunk of the documents the results came from — shows whether the best chunk of each document was picked.",
  },
  {
    value: "dataset",
    label: "Whole dataset",
    hint: "Every chunk in the run. Shows where the query lands in the corpus and what neighbourhoods it missed.",
  },
];

const COLOR_MODES: { value: ColorBy; label: string; hint: string }[] = [
  {
    value: "role",
    label: "Role",
    hint: "Query, result and context — what each point is to this search.",
  },
  {
    value: "document",
    label: "Document",
    hint: "Which document each chunk came from. Hits keep their larger size and ring, so role stays readable.",
  },
];

const scopeLabel = (scope: ProjectionScope) =>
  SCOPES.find((s) => s.value === scope)?.label ?? scope;

/**
 * The vector-space view: query, results and surrounding corpus laid out in 2D
 * or 3D by a dimensionality-reduction algorithm the user picks.
 *
 * A ranked list cannot show *why* a chunk was close. This can: a query sitting
 * inside a tight cluster explains near-identical results; a query in empty
 * space explains why the top hit still isn't very good.
 *
 * Everything around the plot is built to keep the plot's box a fixed size. Each
 * knob here is a new projection — a round trip that can take seconds — and a
 * panel that collapses to a spinner and springs back on every turn of a knob
 * moves the whole page under the pointer. So the layout being replaced stays
 * where it is under a veil, and the plot fills the room the panel already had.
 */
const VectorSpacePanel: React.FC<VectorSpacePanelProps> = ({
  detail,
  highlighted,
  onHighlight,
  embedded = false,
}) => {
  const { algorithms, loading: algorithmsLoading } = useProjectionAlgorithms();
  const { data, loading, error, run, reset } = useProjection();

  const [scope, setScope] = useState<ProjectionScope>("results");
  const [algorithm, setAlgorithm] = useState("pca");
  const [dimensions, setDimensions] = useState<2 | 3>(2);
  const [backgroundLimit, setBackgroundLimit] = useState(1500);
  const [params, setParams] = useState<Record<string, number>>({});
  const [colorBy, setColorBy] = useState<ColorBy>("role");
  // Clicking a legend entry narrows the plot to one document; clicking it again
  // clears it. The plot keeps the other points visible but faded, so a document
  // is read *in place* rather than pulled out of its surroundings.
  const [isolated, setIsolated] = useState<string | null>(null);
  // True when the settings have moved on from what `data` was computed with, so
  // a manual-run algorithm can say the plot is out of date instead of lying.
  const [stale, setStale] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const selected = algorithms.find((a) => a.id === algorithm);
  // Whether an algorithm is cheap enough to re-run on every knob turn is a
  // property of the algorithm, so the server declares it. PCA is a single SVD;
  // the manifold methods are superlinear and wait for an explicit Run rather
  // than firing multi-second jobs on each keystroke.
  const autoRun = selected?.autoRun ?? false;

  // Final hits define what is marked as a result and which documents the
  // "Result documents" scope draws from.
  const hits = useMemo(
    () => detail.stages?.final ?? detail.results,
    [detail],
  );
  const request = useMemo(
    () => ({
      runId: detail.pipelineId,
      scope,
      algorithm,
      dimensions,
      queries: [{ id: detail.id, text: detail.renderedText }],
      chunkIds: hits
        .map((hit) => hit.chunkId)
        .filter((id): id is string => Boolean(id)),
      documentIds: [
        ...new Set(
          hits
            .map((hit) => hit.documentId)
            .filter((id): id is string => Boolean(id)),
        ),
      ],
      backgroundLimit: scope === "results" ? 0 : backgroundLimit,
      params,
    }),
    [detail, scope, algorithm, dimensions, hits, backgroundLimit, params],
  );

  // Reset a chosen algorithm's params to its declared defaults, so switching to
  // t-SNE never sends it UMAP's knobs.
  useEffect(() => {
    if (!selected) return;
    setParams(
      Object.fromEntries(selected.params.map((p) => [p.name, p.default])),
    );
  }, [selected]);

  // Clear the plot when the inspected search changes — the old layout describes
  // a different query and must not linger under a new heading.
  useEffect(() => {
    reset();
    setStale(false);
    setIsolated(null);
  }, [detail.id, reset]);

  const requestRef = useRef(request);
  requestRef.current = request;

  useEffect(() => {
    if (autoRun) {
      void run(requestRef.current);
      setStale(false);
    } else {
      setStale(true);
    }
    // Deliberately keyed on the request's *identity*: any settings change is a
    // new projection, and `run` aborts whatever is in flight.
  }, [request, autoRun, run]);

  const algorithmOptions = algorithms.map((a) => ({
    value: a.id,
    label: a.available ? a.label : `${a.label} (unavailable)`,
    disabled: !a.available,
  }));

  const meta = data?.meta;
  const points = data?.points;

  const legend = useMemo(
    () => buildDocumentLegend(points ?? []),
    [points],
  );

  // A document that has vanished from the current layout must not keep the plot
  // filtered to nothing.
  useEffect(() => {
    if (isolated && !legend.colors[isolated]) setIsolated(null);
  }, [isolated, legend]);

  // PCA reports how much of the original variance each plotted axis carries,
  // which is exactly the caveat an axis label should carry: at 4% the axis is a
  // coarse summary, and the reader should know that while looking at it.
  const axisNotes = useMemo(() => {
    const variance = meta?.algorithmMeta.explainedVariance;
    if (!Array.isArray(variance)) return undefined;
    return (variance as number[]).map((v) => `${(v * 100).toFixed(1)}%`);
  }, [meta]);

  const scopeHint = SCOPES.find((s) => s.value === scope)?.hint;

  return (
    <ExpandRegion
      expanded={expanded}
      onCollapse={() => setExpanded(false)}
      label="Vector space, full screen"
    >
      <Panel
        flush={embedded && !expanded}
        className={cx(
          "flex min-h-0 flex-col",
          expanded
            ? "h-full"
            : embedded
              ? "h-full border-0"
              : "h-[34rem]",
        )}
      >
        <PanelHeader
          title="Vector space"
          description={
            selected
              ? selected.description
              : "Where the query and its results sit among the embedded chunks."
          }
          actions={
            <>
              {!autoRun && (
                <Button
                  variant={stale ? "primary" : "secondary"}
                  size="sm"
                  icon={stale ? <Play size={12} /> : <RotateCw size={12} />}
                  loading={loading}
                  disabled={selected ? !selected.available : true}
                  onClick={() => {
                    void run(request);
                    setStale(false);
                  }}
                >
                  {stale ? "Run projection" : "Re-run"}
                </Button>
              )}
              <ExpandToggle
                expanded={expanded}
                onToggle={() => setExpanded((prev) => !prev)}
              />
            </>
          }
        />

        {/* One control strip, read left to right as a sentence: what to show,
            how to lay it out, how to colour it. Stacked Field labels and their
            help text would cost more height than the plot can spare in half a
            screen, so the labels sit inline and the explanations are on hover —
            the same trade the trace table's stage headers make. */}
        <div className="shrink-0 border-b border-line px-3 py-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Segmented
              label="show"
              value={scope}
              options={SCOPES}
              onChange={setScope}
            />

            <label className="flex items-center gap-1.5" title={selected?.description}>
              <span className="type-meta text-ink-muted">by</span>
              <Select
                className="w-32"
                value={algorithm}
                options={algorithmOptions}
                disabled={algorithmsLoading}
                onChange={(e) => setAlgorithm(e.target.value)}
              />
            </label>

            <Segmented
              label="in"
              value={dimensions}
              options={[
                {
                  value: 2 as const,
                  label: "2D",
                  hint: "Flat — every point is always visible.",
                },
                {
                  value: 3 as const,
                  label: "3D",
                  hint: "Adds a third axis; drag to rotate, which is how depth gets resolved.",
                },
              ]}
              onChange={setDimensions}
            />

            <Segmented
              label="colour"
              value={colorBy}
              options={COLOR_MODES}
              onChange={setColorBy}
            />

            {scope !== "results" && (
              <label
                className="flex items-center gap-1.5"
                title={
                  selected?.maxPoints
                    ? `Cap on surrounding chunks. ${selected.label} takes at most ${selected.maxPoints}.`
                    : "Cap on surrounding chunks."
                }
              >
                <span className="type-meta text-ink-muted">context</span>
                <NumberInput
                  className="w-20"
                  min={0}
                  max={10000}
                  step={100}
                  value={backgroundLimit}
                  onChange={(e) =>
                    setBackgroundLimit(Number(e.target.value) || 0)
                  }
                />
              </label>
            )}

            {selected?.params.map((param) => (
              <label
                key={param.name}
                className="flex items-center gap-1.5"
                title={param.description}
              >
                <span className="type-meta text-ink-muted">{param.label}</span>
                <NumberInput
                  className="w-20"
                  min={param.minimum}
                  max={param.maximum}
                  step={param.step}
                  value={params[param.name] ?? param.default}
                  onChange={(e) =>
                    setParams((prev) => ({
                      ...prev,
                      [param.name]: Number(e.target.value),
                    }))
                  }
                />
              </label>
            ))}
          </div>

          {/* One line, always one line: what the chosen scope actually plots. */}
          {scopeHint && (
            <p className="type-meta mt-1.5 truncate text-ink-muted" title={scopeHint}>
              {scopeHint}
            </p>
          )}

          {selected && !selected.available && (
            <div className="mt-2">
              <ErrorBanner
                message={
                  selected.unavailableReason ??
                  `${selected.label} is not available on this server.`
                }
              />
            </div>
          )}
          {error && (
            <div className="mt-2">
              <ErrorBanner message={error} />
            </div>
          )}
        </div>

        {/* The stage. Its size comes from the panel and never from what is
            inside it, so a projection can start, finish or fail without moving
            a pixel of the page. */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          {data ? (
            <>
              {/* A manual-run algorithm keeps the previous plot on screen while
                  the settings have already moved on. Say so on the plot itself —
                  an unlabelled stale layout is worse than no layout. */}
              {stale && (
                <div className="shrink-0 bg-warn/10 px-3 py-1 text-2xs text-warn">
                  Showing the previous projection — settings changed since it was
                  computed.
                </div>
              )}
              {/* The padding lives on the wrapper, never on the plot's own
                  box: the plot measures its content box and paints across its
                  padding box, so padding there would stretch the canvas. */}
              <div className="min-h-0 flex-1 px-3 py-2">
                <ScatterPlot
                  className="h-full"
                  points={data.points}
                  dimensions={data.dimensions === 3 ? 3 : 2}
                  highlighted={highlighted}
                  onHighlight={onHighlight}
                  axisPrefix={selected?.axisPrefix ?? "Dim"}
                  metricAxes={selected?.metricAxes ?? false}
                  axisNotes={axisNotes}
                  colorBy={colorBy}
                  documentColors={legend.colors}
                  otherColor={OTHER_DOCUMENT_COLOR}
                  isolatedDocument={isolated}
                />
              </div>
            </>
          ) : (
            <div className="grid min-h-0 flex-1 place-items-center">
              {!loading && (
                <EmptyState
                  title={stale ? "Ready to project" : "No projection yet"}
                  description={
                    stale
                      ? `${selected?.label ?? algorithm} runs on demand because it is expensive on large point sets. Press Run projection.`
                      : "Pick a scope and an algorithm to lay these vectors out."
                  }
                />
              )}
            </div>
          )}

          {/* The veil, not a swap: the outgoing layout stays legible underneath
              so the eye keeps its place, and is unclickable so nothing can be
              read off a plot that is being replaced. */}
          {loading && (
            <div className="absolute inset-0 z-10 grid place-items-center bg-surface-app/75">
              {/* The label is a card, not text laid over the plot: printed
                  straight onto a point cloud it becomes part of the picture. */}
              <div
                role="status"
                className="flex items-center gap-2 rounded-md border border-line bg-surface-raised px-3 py-2 text-ink-dim shadow-lg"
              >
                <Loader2 aria-hidden size={14} className="animate-spin" />
                <span className="text-sm">
                  Projecting with {selected?.label ?? algorithm}…
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Both footers stay one line high — they sit under a plot whose height
            is whatever they leave, and a legend that wraps to three rows on one
            search and one row on the next resizes the chart between searches. */}
        <div className="flex shrink-0 items-center gap-x-4 overflow-x-auto border-t border-line px-3 py-2 text-2xs whitespace-nowrap text-ink-muted">
          {colorBy === "role" ? (
            <>
              <span className="flex items-center gap-1">
                <span
                  aria-hidden
                  className="inline-block h-2 w-2 rounded-full bg-ink"
                />
                query
              </span>
              <span className="flex items-center gap-1">
                <span
                  aria-hidden
                  className="inline-block h-2 w-2 rounded-full bg-accent"
                />
                result ({meta?.results ?? 0})
              </span>
              {(meta?.context ?? 0) > 0 && (
                <span className="flex items-center gap-1">
                  <span
                    aria-hidden
                    className="inline-block h-2 w-2 rounded-full bg-plot-context"
                  />
                  context ({meta?.context})
                </span>
              )}
            </>
          ) : (
            <DocumentLegendRow
              legend={legend}
              isolated={isolated}
              onIsolate={(id) => setIsolated((prev) => (prev === id ? null : id))}
            />
          )}
        </div>

        <div className="flex shrink-0 items-center gap-x-4 overflow-x-auto border-t border-line px-3 py-2 text-2xs whitespace-nowrap text-ink-muted">
          {data ? (
            <>
              <span className="font-mono tabular-nums">
                {scopeLabel(data.scope)} · {data.algorithm} · {data.dimensions}D ·{" "}
                {meta?.durationMs.toFixed(0)}ms
              </span>
              {axisNotes && (
                <span
                  className="font-mono tabular-nums"
                  title="Share of the original variance each plotted axis carries. Low values mean the layout is a coarse summary."
                >
                  variance {axisNotes.join(" / ")}
                </span>
              )}
              {typeof meta?.algorithmMeta.stress === "number" && (
                <span
                  className="font-mono tabular-nums"
                  title="Normalised discrepancy between the plotted distances and the true ones. Under ~0.1 the layout is faithful; over ~0.2 read groupings only."
                >
                  stress {(meta.algorithmMeta.stress as number).toFixed(3)}
                </span>
              )}
              {/* The one caveat that has to travel with the picture: on these
                  layouts a coordinate is not a measurement, so the axes carry a
                  frame and a grid but no numbers. */}
              {selected && !selected.metricAxes && (
                <span title="This algorithm's axes are an arbitrary basis — only the groupings mean anything, not positions or gaps.">
                  axes carry no units — read groupings, not positions
                </span>
              )}
              {meta?.truncated && (
                <span className="text-warn">
                  showing {meta.context} of {meta.available} context chunks —
                  raise the cap to see more
                </span>
              )}
            </>
          ) : (
            <span>
              {dimensions}D · {scopeLabel(scope)}
            </span>
          )}
        </div>
      </Panel>
    </ExpandRegion>
  );
};

/**
 * Inline label plus a set of mutually exclusive buttons.
 *
 * The strip's one repeated shape, so scope, dimensions and colour mode all read
 * as the same kind of choice — which they are.
 */
function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="type-meta shrink-0 text-ink-muted">{label}</span>
      <div className="flex overflow-hidden rounded-sm border border-line">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            title={option.hint}
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
            className={cx(
              "cursor-pointer border-r border-line px-2 py-1 text-xs transition-colors last:border-r-0",
              value === option.value
                ? "bg-accent-active text-ink"
                : "text-ink-muted hover:text-ink",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The document legend: named colours, and a click target per document.
 *
 * The palette holds four hues (see `documentPalette`), so a corpus with more
 * documents than that has a neutral remainder. Isolation is what makes that
 * cap survivable — any document, coloured or not, can be read on its own by
 * clicking through, and every point names its document on hover.
 */
const DocumentLegendRow: React.FC<{
  legend: ReturnType<typeof buildDocumentLegend>;
  isolated: string | null;
  onIsolate: (documentId: string) => void;
}> = ({ legend, isolated, onIsolate }) => {
  if (legend.series.length === 0) {
    return <span>No documents to colour — these points have no source document.</span>;
  }
  return (
    <>
      {legend.series.map((series) => (
        <button
          key={series.documentId}
          type="button"
          title={`${series.label} — ${series.points} chunks, ${series.results} in the results. Click to isolate.`}
          onClick={() => onIsolate(series.documentId)}
          className={cx(
            "flex max-w-[260px] shrink-0 cursor-pointer items-center gap-1 transition-colors hover:text-ink",
            isolated === series.documentId && "text-ink",
          )}
        >
          <span
            aria-hidden
            className="inline-block h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: series.color }}
          />
          <span className="truncate">{series.label}</span>
          <span className="font-mono tabular-nums">({series.points})</span>
        </button>
      ))}
      {legend.otherDocuments > 0 && (
        <span
          className="flex shrink-0 items-center gap-1"
          title="Documents past the fourth share one colour: a scatter plot compares every pair of colours at once, and beyond four hues some pairs stop being distinguishable to colourblind readers. Hover any point to see its document."
        >
          <span
            aria-hidden
            className="inline-block h-2 w-2 rounded-full bg-plot-context"
          />
          {legend.otherDocuments} other document
          {legend.otherDocuments === 1 ? "" : "s"} ({legend.otherPoints})
        </span>
      )}
      {isolated && (
        <span className="shrink-0 text-ink-dim">
          isolated — click the highlighted document again to clear
        </span>
      )}
    </>
  );
};

export default VectorSpacePanel;
