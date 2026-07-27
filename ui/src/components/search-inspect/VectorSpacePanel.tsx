import React, { useEffect, useMemo, useRef, useState } from "react";
import { Play, RotateCw } from "lucide-react";
import { ProjectionScope } from "../../api/projection";
import { SearchDetail } from "../../api/searches";
import { useProjection, useProjectionAlgorithms } from "../../hooks/useProjection";
import {
  Button,
  EmptyState,
  ErrorBanner,
  Field,
  LoadingState,
  NumberInput,
  Panel,
  PanelBody,
  PanelHeader,
  Select,
  cx,
} from "../ui";
import ScatterPlot from "./ScatterPlot";

interface VectorSpacePanelProps {
  detail: SearchDetail;
  highlighted: string | null;
  onHighlight: (chunkKey: string | null) => void;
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

// PCA is a single SVD — fast enough to re-run on every knob turn. t-SNE and
// UMAP are iterative and superlinear in point count; auto-running those on each
// keystroke would fire off multi-second jobs nobody asked for, so they wait for
// an explicit Run.
const AUTO_RUN_ALGORITHMS = ["pca"];

const scopeLabel = (scope: ProjectionScope) =>
  SCOPES.find((s) => s.value === scope)?.label ?? scope;

/**
 * The vector-space view: query, results and surrounding corpus laid out in 2D
 * or 3D by a dimensionality-reduction algorithm the user picks.
 *
 * A ranked list cannot show *why* a chunk was close. This can: a query sitting
 * inside a tight cluster explains near-identical results; a query in empty
 * space explains why the top hit still isn't very good.
 */
const VectorSpacePanel: React.FC<VectorSpacePanelProps> = ({
  detail,
  highlighted,
  onHighlight,
}) => {
  const { algorithms, loading: algorithmsLoading } = useProjectionAlgorithms();
  const { data, loading, error, run, reset } = useProjection();

  const [scope, setScope] = useState<ProjectionScope>("results");
  const [algorithm, setAlgorithm] = useState("pca");
  const [dimensions, setDimensions] = useState<2 | 3>(2);
  const [backgroundLimit, setBackgroundLimit] = useState(1500);
  const [params, setParams] = useState<Record<string, number>>({});
  // True when the settings have moved on from what `data` was computed with, so
  // a manual-run algorithm can say the plot is out of date instead of lying.
  const [stale, setStale] = useState(false);

  const selected = algorithms.find((a) => a.id === algorithm);
  const autoRun = AUTO_RUN_ALGORITHMS.includes(algorithm);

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

  return (
    <Panel>
      <PanelHeader
        title="Vector space"
        description={
          selected
            ? selected.description
            : "Where the query and its results sit among the embedded chunks."
        }
        actions={
          !autoRun && (
            <Button
              variant={stale ? "primary" : "secondary"}
              size="sm"
              icon={stale ? <Play size={12} /> : <RotateCw size={12} />}
              loading={loading}
              onClick={() => {
                void run(request);
                setStale(false);
              }}
            >
              {stale ? "Run projection" : "Re-run"}
            </Button>
          )
        }
      />

      <PanelBody>
        <div className="flex flex-col gap-3">
          {/* Scope: the question the plot answers, so it leads. */}
          <Field
            label="Show"
            description={SCOPES.find((s) => s.value === scope)?.hint}
          >
            <div className="flex flex-wrap gap-1">
              {SCOPES.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  title={option.hint}
                  onClick={() => setScope(option.value)}
                  className={cx(
                    "cursor-pointer rounded-md border px-2 py-0.5 text-[11px] transition-colors",
                    scope === option.value
                      ? "border-accent bg-accent-active text-ink"
                      : "border-line text-ink-muted hover:text-ink",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </Field>

          <div className="flex flex-wrap items-start gap-3">
            <Field label="Algorithm" className="w-40">
              <Select
                value={algorithm}
                options={algorithmOptions}
                disabled={algorithmsLoading}
                onChange={(e) => setAlgorithm(e.target.value)}
              />
            </Field>

            <Field label="Dimensions" className="w-28">
              <div className="flex gap-1">
                {([2, 3] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setDimensions(value)}
                    className={cx(
                      "flex-1 cursor-pointer rounded-sm border py-1 text-[11px] transition-colors",
                      dimensions === value
                        ? "border-accent bg-accent-active text-ink"
                        : "border-line text-ink-muted hover:text-ink",
                    )}
                  >
                    {value}D
                  </button>
                ))}
              </div>
            </Field>

            {scope !== "results" && (
              <Field
                label="Context points"
                className="w-32"
                description="Cap on surrounding chunks."
              >
                <NumberInput
                  min={0}
                  max={10000}
                  step={100}
                  value={backgroundLimit}
                  onChange={(e) =>
                    setBackgroundLimit(Number(e.target.value) || 0)
                  }
                />
              </Field>
            )}

            {selected?.params.map((param) => (
              <Field
                key={param.name}
                label={param.label}
                className="w-32"
                description={param.description}
              >
                <NumberInput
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
              </Field>
            ))}
          </div>

          {selected && !selected.available && (
            <ErrorBanner
              message={
                selected.unavailableReason ??
                `${selected.label} is not available on this server.`
              }
            />
          )}
          {error && <ErrorBanner message={error} />}
        </div>
      </PanelBody>

      {loading ? (
        <LoadingState label={`Projecting with ${selected?.label ?? algorithm}…`} />
      ) : !data ? (
        <EmptyState
          title={stale ? "Ready to project" : "No projection yet"}
          description={
            stale
              ? `${selected?.label ?? algorithm} runs on demand because it is expensive on large point sets. Press Run projection.`
              : "Pick a scope and an algorithm to lay these vectors out."
          }
        />
      ) : (
        <>
          {/* A manual-run algorithm keeps the previous plot on screen while the
              settings have already moved on. Say so on the plot itself — an
              unlabelled stale layout is worse than no layout. */}
          {stale && (
            <div className="border-t border-line bg-warn/10 px-3 py-1 text-[10px] text-warn">
              Showing the previous projection — settings changed since it was
              computed.
            </div>
          )}
          <div className="border-t border-line px-3 py-2">
            <ScatterPlot
              points={data.points}
              dimensions={data.dimensions === 3 ? 3 : 2}
              highlighted={highlighted}
              onHighlight={onHighlight}
            />
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line px-3 py-2 text-[10px] text-ink-muted">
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
            <span className="font-mono tabular-nums">
              {scopeLabel(data.scope)} · {data.algorithm} · {data.dimensions}D ·{" "}
              {meta?.durationMs.toFixed(0)}ms
            </span>
            {Array.isArray(meta?.algorithmMeta.explainedVariance) && (
              <span
                className="font-mono tabular-nums"
                title="Share of the original variance each plotted axis carries. Low values mean the layout is a coarse summary."
              >
                variance{" "}
                {(meta.algorithmMeta.explainedVariance as number[])
                  .map((v) => `${(v * 100).toFixed(1)}%`)
                  .join(" / ")}
              </span>
            )}
            {meta?.truncated && (
              <span className="text-warn">
                showing {meta.context} of {meta.available} context chunks —
                raise the cap to see more
              </span>
            )}
          </div>
        </>
      )}
    </Panel>
  );
};

export default VectorSpacePanel;
