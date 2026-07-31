import { cx } from "./cx";

/**
 * Countdown bar for a view that refreshes itself on an interval.
 *
 * The fill runs over exactly one poll interval and restarts on each poll (the
 * `cycle` key remounts it), so the reader can see that the data is live and
 * when it changes next — without that, a table that silently rewrites itself
 * looks like a glitch.
 */
interface PollCountdownProps {
  /** Poll cycle counter, from `usePolling`. Restarts the fill when it changes. */
  cycle: number;
  intervalMs: number;
  className?: string;
  title?: string;
}

export const PollCountdown = ({
  cycle,
  intervalMs,
  className,
  title = "Live — the bar shows when the data refreshes next",
}: PollCountdownProps) => (
  <div
    className={cx(
      "h-0.5 shrink-0 overflow-hidden rounded-full bg-surface-raised",
      className,
    )}
    role="progressbar"
    aria-label="Time until next data refresh"
    title={title}
  >
    <div
      key={cycle}
      className="h-full rounded-full bg-accent/60"
      style={{
        animation: `emd-poll-progress ${intervalMs}ms linear forwards`,
      }}
    />
  </div>
);
