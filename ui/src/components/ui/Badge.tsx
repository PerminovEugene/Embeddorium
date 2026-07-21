import React from "react";
import { cx } from "./cx";

/**
 * Semantic tones. These map onto the status colours and must keep their
 * meaning: `ok` for healthy/succeeded, `warn` for degraded, `danger` for
 * failed/destructive, `accent` for retrieval stages, `secondary` for
 * rerank/fusion/evaluation stages, `neutral` for everything else.
 */
export type Tone =
  | "neutral"
  | "accent"
  | "secondary"
  | "ok"
  | "warn"
  | "danger";

const TONES: Record<Tone, string> = {
  neutral: "border-line text-ink-dim bg-surface-raised",
  accent: "border-accent/35 text-accent bg-accent/10",
  secondary: "border-secondary/35 text-secondary bg-secondary/10",
  ok: "border-ok/35 text-ok bg-ok/10",
  warn: "border-warn/35 text-warn bg-warn/10",
  danger: "border-danger/35 text-danger bg-danger/10",
};

interface BadgeProps {
  children: React.ReactNode;
  tone?: Tone;
  // Renders a leading status dot. Use for connection/run state, not labels.
  dot?: boolean;
  // Technical values (model names, ids) read better in mono.
  mono?: boolean;
  icon?: React.ReactNode;
  title?: string;
  className?: string;
}

export const Badge: React.FC<BadgeProps> = ({
  children,
  tone = "neutral",
  dot = false,
  mono = false,
  icon,
  title,
  className,
}) => (
  <span
    title={title}
    className={cx(
      "inline-flex max-w-full items-center gap-1 rounded-xs border px-1.5",
      "py-px text-[10px] leading-[16px] whitespace-nowrap",
      mono && "font-mono",
      TONES[tone],
      className
    )}
  >
    {dot && (
      <span
        aria-hidden
        className="h-1.5 w-1.5 shrink-0 rounded-full bg-current"
      />
    )}
    {icon}
    <span className="truncate">{children}</span>
  </span>
);

/**
 * Run/job lifecycle state. Maps backend status strings onto tones so every
 * page renders the same status the same way.
 *
 * Unknown statuses fall through to neutral rather than being coerced into a
 * colour that would misreport them.
 */
const RUN_TONES: Record<string, Tone> = {
  pending: "neutral",
  queued: "neutral",
  created: "neutral",
  running: "accent",
  in_progress: "accent",
  processing: "accent",
  succeeded: "ok",
  success: "ok",
  completed: "ok",
  done: "ok",
  finished: "ok",
  partial: "warn",
  degraded: "warn",
  cancelled: "warn",
  canceled: "warn",
  failed: "danger",
  error: "danger",
};

export const RunStatus: React.FC<{ status: string | null | undefined }> = ({
  status,
}) => {
  if (!status) return <span className="text-ink-muted">—</span>;
  const key = status.toLowerCase();
  const tone = RUN_TONES[key] ?? "neutral";
  return (
    <Badge tone={tone} dot>
      {key.replace(/_/g, " ")}
    </Badge>
  );
};

/**
 * Generic health/connection state where the caller already knows the tone.
 * Kept separate from RunStatus so run lifecycles can't drift from it.
 */
export const StatusBadge: React.FC<{
  tone: Tone;
  children: React.ReactNode;
  title?: string;
}> = ({ tone, children, title }) => (
  <Badge tone={tone} dot title={title}>
    {children}
  </Badge>
);

/** A model identifier. Always mono, always truncated with a full-value title. */
export const ModelBadge: React.FC<{ model: string | null | undefined }> = ({
  model,
}) =>
  model ? (
    <Badge tone="neutral" mono title={model}>
      {model}
    </Badge>
  ) : (
    <span className="text-ink-muted">—</span>
  );

/** A provider capability (embedding / reranker / cross-encoder / text). */
const CAPABILITY_TONES: Record<string, Tone> = {
  embedding: "accent",
  text: "neutral",
  "long-text": "neutral",
  reranker: "secondary",
  "cross-encoder": "secondary",
};

export const ProviderBadge: React.FC<{ capability: string }> = ({
  capability,
}) => (
  <Badge tone={CAPABILITY_TONES[capability] ?? "neutral"}>{capability}</Badge>
);
