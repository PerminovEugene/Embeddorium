import { ProjectionPoint } from "../../api/projection";

/**
 * Categorical colours for "colour by document" in the vector-space plot.
 *
 * Four slots, and deliberately not more. A scatter plot puts every pair of
 * series side by side, so a palette for it has to clear colour-separation on
 * *all* pairs rather than only on adjacent ones — and past four hues on this
 * dark surface no ordering does. These four were picked by running the whole
 * candidate set through the palette validator against `--color-surface-app`
 * (#07111c) with all pairs in play: worst pair ΔE 9.2 under simulated
 * protanopia/deuteranopia, 24.0 with normal vision, every slot ≥ 3:1 contrast.
 *
 * Documents beyond the fourth share one neutral colour and are named on hover
 * and in the legend, rather than being given a fifth hue that some readers
 * cannot tell from a colour already on screen.
 */
export const DOCUMENT_COLORS = [
  "#3987e5", // blue
  "#c98500", // yellow
  "#d55181", // magenta
  "#008300", // green
] as const;

/**
 * Everything past the fourth document, and any point with no document.
 *
 * The same value as `--color-plot-context`: an uncoloured document is exactly
 * the background population that token already stands for. Canvas needs a
 * literal, so it is repeated here rather than resolved from the stylesheet.
 */
export const OTHER_DOCUMENT_COLOR = "#4a6f88";

export interface DocumentSeries {
  documentId: string;
  label: string;
  color: string;
  points: number;
  results: number;
}

export interface DocumentLegend {
  series: DocumentSeries[];
  /** Documents folded into the neutral "other" colour. */
  otherDocuments: number;
  otherPoints: number;
  /** documentId -> colour, for the plot. */
  colors: Record<string, string>;
}

/**
 * Assign colours to the documents in a projection.
 *
 * Slots go to the documents the *results* came from, in result-rank order: hue
 * follows the entity, and retrieval rank is fixed for a given search, so no
 * plot control — scope, context cap, algorithm — can repaint a document the
 * reader has already learned. Documents that appear only as context keep the
 * neutral colour, which is also the honest reading: they are the background the
 * hits are being seen against.
 */
export function buildDocumentLegend(points: ProjectionPoint[]): DocumentLegend {
  const stats = new Map<
    string,
    { label: string; points: number; results: number; bestRank: number }
  >();

  for (const point of points) {
    if (point.kind === "query" || !point.documentId) continue;
    const entry = stats.get(point.documentId) ?? {
      label: point.documentLabel || point.documentId,
      points: 0,
      results: 0,
      bestRank: Number.POSITIVE_INFINITY,
    };
    entry.points += 1;
    if (point.kind === "result") {
      entry.results += 1;
      if (point.rank !== null) entry.bestRank = Math.min(entry.bestRank, point.rank);
    }
    stats.set(point.documentId, entry);
  }

  const ranked = [...stats.entries()].sort(
    ([aId, a], [bId, b]) =>
      a.bestRank - b.bestRank ||
      b.points - a.points ||
      // Only ever reached by documents with no results at all; ordering them by
      // id keeps the legend stable rather than at the mercy of scroll order.
      aId.localeCompare(bId),
  );

  const series: DocumentSeries[] = [];
  const colors: Record<string, string> = {};
  let otherDocuments = 0;
  let otherPoints = 0;

  for (const [documentId, entry] of ranked) {
    if (series.length < DOCUMENT_COLORS.length && entry.results > 0) {
      const color = DOCUMENT_COLORS[series.length];
      colors[documentId] = color;
      series.push({ documentId, label: entry.label, color, points: entry.points, results: entry.results });
    } else {
      otherDocuments += 1;
      otherPoints += entry.points;
    }
  }

  return { series, otherDocuments, otherPoints, colors };
}
