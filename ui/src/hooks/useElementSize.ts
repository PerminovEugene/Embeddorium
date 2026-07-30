import { useEffect, useRef, useState } from "react";

export interface ElementSize {
  width: number;
  height: number;
}

/**
 * Live content-box size of an element, in CSS pixels.
 *
 * For the charts, which paint into a box the layout decides: a canvas needs its
 * dimensions as numbers, and an SVG needs to know how much width its columns
 * may spread across. Both must follow the panel they live in — including when
 * that panel becomes the whole viewport.
 *
 * The state object keeps its identity while the measurement is unchanged, so a
 * ResizeObserver callback that fires without a real change (a re-layout at the
 * same size) cannot cascade into a repaint.
 */
export function useElementSize<T extends Element>(): [
  React.RefObject<T | null>,
  ElementSize,
] {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState<ElementSize>({ width: 0, height: 0 });

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      // `|| 0` rather than a bare read: a test double or a display:none
      // ancestor can leave a dimension undefined, and a NaN would travel all
      // the way into a canvas coordinate.
      const width = entry.contentRect.width || 0;
      const height = entry.contentRect.height || 0;
      setSize((prev) =>
        prev.width === width && prev.height === height ? prev : { width, height },
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return [ref, size];
}
