import React from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { Button } from "./Button";
import { cx } from "./cx";

interface EmptyStateProps {
  // What is missing, e.g. "No providers configured".
  title: string;
  // How the user creates the first one. Keep it to one sentence.
  description?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  // `inline` fits inside a table body or a narrow panel.
  size?: "inline" | "block";
}

/**
 * Shown when a collection is legitimately empty. Distinct from ErrorState:
 * empty is a normal condition, an error is not.
 */
export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  icon,
  action,
  size = "block",
}) => (
  <div
    className={cx(
      "flex flex-col items-center justify-center gap-2 text-center",
      size === "block" ? "px-4 py-10" : "px-3 py-6"
    )}
  >
    {icon && <span className="text-ink-muted">{icon}</span>}
    <p className="text-sm font-medium text-ink-dim">{title}</p>
    {description && (
      <p className="max-w-sm text-xs text-ink-muted">{description}</p>
    )}
    {action && <div className="mt-1">{action}</div>}
  </div>
);

interface ErrorStateProps {
  // The failure, in the user's terms.
  title?: string;
  // The underlying message from the API or thrown error.
  message: string;
  onRetry?: () => void;
  size?: "inline" | "block";
}

/** A failed load or action, with a retry affordance where one makes sense. */
export const ErrorState: React.FC<ErrorStateProps> = ({
  title = "Something went wrong",
  message,
  onRetry,
  size = "block",
}) => (
  <div
    role="alert"
    className={cx(
      "flex flex-col items-center justify-center gap-2 text-center",
      size === "block" ? "px-4 py-10" : "px-3 py-5"
    )}
  >
    <AlertTriangle aria-hidden size={16} className="text-danger" />
    <p className="text-sm font-medium text-ink">{title}</p>
    <p className="max-w-md font-mono text-xs break-words text-ink-muted">
      {message}
    </p>
    {onRetry && (
      <Button size="sm" onClick={onRetry} className="mt-1">
        Retry
      </Button>
    )}
  </div>
);

/** Inline banner for an action that failed without invalidating the view. */
export const ErrorBanner: React.FC<{
  message: string;
  onDismiss?: () => void;
}> = ({ message, onDismiss }) => (
  <div
    role="alert"
    className="flex items-start gap-2 rounded-sm border border-danger/40 bg-danger/10 px-2.5 py-2"
  >
    <AlertTriangle
      aria-hidden
      size={13}
      className="mt-px shrink-0 text-danger"
    />
    <p className="min-w-0 flex-1 text-xs break-words text-danger">
      {message}
    </p>
    {onDismiss && (
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss error"
        className="shrink-0 cursor-pointer text-danger/70 transition-colors duration-150 hover:text-danger"
      >
        ✕
      </button>
    )}
  </div>
);

/**
 * Inline banner for a view that rendered, but not with the data it claims.
 *
 * Distinct from ErrorBanner: nothing failed from the user's point of view — a
 * stage silently did less than it says it did, and the numbers on screen are
 * real but mean something other than their label. That is a `warn`, and it must
 * be louder than a badge because the page otherwise looks entirely healthy.
 */
export const WarningBanner: React.FC<{
  title?: string;
  message: string;
  /**
   * Specifics behind the message — one line each, capped by the caller. A
   * warning the user is expected to act on has to say *which* things are
   * affected, or the only available response is to distrust everything.
   */
  details?: string[];
  /**
   * The control that resolves the warning. Lives inside the banner rather than
   * elsewhere on the page: a condition serious enough to warrant this treatment
   * should not make the reader go hunting for the fix.
   */
  action?: React.ReactNode;
  onDismiss?: () => void;
}> = ({ title, message, details, action, onDismiss }) => (
  <div
    role="status"
    className="flex items-start gap-2 rounded-sm border border-warn/40 bg-warn/10 px-2.5 py-2"
  >
    <AlertTriangle aria-hidden size={13} className="mt-px shrink-0 text-warn" />
    <div className="min-w-0 flex-1 text-xs break-words text-warn">
      {title && <p className="font-medium">{title}</p>}
      <p className={cx(title && "mt-0.5 text-warn/85")}>{message}</p>
      {details && details.length > 0 && (
        <ul className="mt-1 flex flex-col gap-0.5 text-warn/75">
          {details.map((detail) => (
            <li key={detail}>• {detail}</li>
          ))}
        </ul>
      )}
      {action && <div className="mt-1.5">{action}</div>}
    </div>
    {onDismiss && (
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss warning"
        className="shrink-0 cursor-pointer text-warn/70 transition-colors duration-150 hover:text-warn"
      >
        ✕
      </button>
    )}
  </div>
);

/** Placeholder block sized to the content it stands in for. */
export const Skeleton: React.FC<{ className?: string }> = ({ className }) => (
  <div
    aria-hidden
    className={cx("animate-pulse rounded-xs bg-surface-raised", className)}
  />
);

/** A few skeleton rows, for lists and tables that are still loading. */
export const SkeletonRows: React.FC<{ rows?: number; className?: string }> = ({
  rows = 5,
  className,
}) => (
  <div className={cx("flex flex-col gap-1.5 p-3", className)}>
    {Array.from({ length: rows }, (_, i) => (
      <Skeleton key={i} className="h-7 w-full" />
    ))}
  </div>
);

/** Centred spinner with an accessible label, for in-flight regions. */
export const LoadingState: React.FC<{ label?: string }> = ({
  label = "Loading…",
}) => (
  <div
    role="status"
    className="flex items-center justify-center gap-2 px-4 py-10 text-ink-muted"
  >
    <Loader2 aria-hidden size={14} className="animate-spin" />
    <span className="text-sm">{label}</span>
  </div>
);
