import React from "react";
import { cx } from "./cx";
import type { Tone } from "./Badge";

interface MetricCardProps {
  // Metric name, e.g. "Recall@10". Rendered in mono — it is a technical name.
  label: string;
  /**
   * The measured value. Pass null when the metric has not been computed:
   * the card renders an explicit em-dash rather than a zero, so an absent
   * measurement is never mistaken for a real one.
   */
  value: string | number | null | undefined;
  // Unit suffix, e.g. "ms". Kept separate so the value stays comparable.
  unit?: string;
  // Change against a baseline run. Only pass when a baseline actually exists.
  delta?: number | null;
  // Whether a higher value is better — decides the delta's colour.
  higherIsBetter?: boolean;
  tone?: Tone;
  hint?: string;
}

const TONE_TEXT: Record<Tone, string> = {
  neutral: "text-ink",
  accent: "text-accent",
  secondary: "text-secondary",
  ok: "text-ok",
  warn: "text-warn",
  danger: "text-danger",
};

/**
 * One measured number. Deliberately has no sparkline: a trend line requires
 * historical series data, which is only rendered where the API returns it.
 */
export const MetricCard: React.FC<MetricCardProps> = ({
  label,
  value,
  unit,
  delta,
  higherIsBetter = true,
  tone = "neutral",
  hint,
}) => {
  const missing = value === null || value === undefined || value === "";
  const improved = delta != null && (higherIsBetter ? delta > 0 : delta < 0);

  return (
    <div
      className="min-w-0 rounded-sm border border-line bg-surface-panel px-2.5 py-2"
      title={hint}
    >
      <p className="truncate font-mono text-[10px] tracking-wide text-ink-muted">
        {label}
      </p>
      <p className="mt-1 flex items-baseline gap-1">
        <span
          className={cx(
            "font-mono text-[16px] leading-none tabular-nums",
            missing ? "text-ink-muted" : TONE_TEXT[tone]
          )}
        >
          {missing ? "—" : value}
        </span>
        {!missing && unit && (
          <span className="font-mono text-[10px] text-ink-muted">{unit}</span>
        )}
      </p>
      {delta != null && delta !== 0 && (
        <p
          className={cx(
            "mt-1 font-mono text-[10px] tabular-nums",
            improved ? "text-ok" : "text-danger"
          )}
        >
          {delta > 0 ? "+" : ""}
          {delta}
        </p>
      )}
    </div>
  );
};

/** Responsive row of MetricCards. */
export const MetricGrid: React.FC<{
  children: React.ReactNode;
  className?: string;
}> = ({ children, className }) => (
  <div
    className={cx(
      "grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(7.5rem,1fr))]",
      className
    )}
  >
    {children}
  </div>
);
