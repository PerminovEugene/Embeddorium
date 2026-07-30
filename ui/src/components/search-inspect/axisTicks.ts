/**
 * Axis tick selection for the vector-space plot.
 *
 * Split out from the canvas drawing so the arithmetic that decides *where the
 * numbers go* can be tested without a rendering context.
 */

/**
 * Tick values at "nice" round intervals covering [lo, hi].
 *
 * Steps are 1, 2 or 5 times a power of ten — the only intervals whose labels a
 * reader can subdivide in their head, which is the entire job of a tick.
 * Returns nothing for a degenerate or non-finite range: the plot is zoomed past
 * the point where a grid means anything, and inventing ticks there would draw
 * NaN coordinates.
 */
export function niceTicks(lo: number, hi: number, target = 6): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return [];
  const rough = (hi - lo) / target;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const normalised = rough / magnitude;
  const step =
    (normalised >= 5 ? 10 : normalised >= 2 ? 5 : normalised >= 1 ? 2 : 1) *
    magnitude;
  const ticks: number[] = [];
  // The epsilon keeps a tick that lands exactly on `hi` from being dropped by
  // accumulated floating-point error in the loop.
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) {
    ticks.push(v);
  }
  return ticks;
}

/**
 * Format a tick without trailing noise, staying readable at any magnitude.
 *
 * The decimal count comes from the *step*, not the value: every label on an
 * axis then carries the same precision, which is what makes a column of them
 * scannable.
 */
export function formatTick(value: number, step: number): string {
  if (value === 0) return "0";
  if (Math.abs(value) >= 10000 || Math.abs(value) < 0.001) {
    return value.toExponential(1);
  }
  const decimals = Math.max(0, -Math.floor(Math.log10(Math.abs(step))));
  return value.toFixed(Math.min(decimals, 4));
}
