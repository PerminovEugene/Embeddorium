import React from "react";
import { Check, Copy } from "lucide-react";
import { cx } from "./cx";

interface CodeValueProps {
  value: string | number | null | undefined;
  // Shortens the middle of long ids/paths while keeping both ends readable.
  truncate?: boolean;
  // Adds a copy-to-clipboard control. Use for ids, paths and URLs.
  copyable?: boolean;
  // Shown instead of the value when it is null/empty.
  fallback?: string;
  className?: string;
}

/** Shortens `abcdef…uvwxyz` style, preserving the discriminating head and tail. */
function middleTruncate(value: string, head = 8, tail = 6): string {
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

/**
 * A technical value: id, model name, path, endpoint, dimension, duration.
 * Always mono. Never wraps. The full value stays reachable via the native
 * tooltip even when the display form is truncated.
 */
export const CodeValue: React.FC<CodeValueProps> = ({
  value,
  truncate = false,
  copyable = false,
  fallback = "—",
  className,
}) => {
  const [copied, setCopied] = React.useState(false);

  // Clear the "copied" acknowledgement after a beat.
  React.useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1200);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (value === null || value === undefined || value === "") {
    return <span className="text-ink-muted">{fallback}</span>;
  }

  const text = String(value);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Clipboard is unavailable (insecure origin or denied permission).
      // The value is still selectable, so fail quietly rather than alarm.
    }
  };

  return (
    <span className={cx("inline-flex min-w-0 items-center gap-1", className)}>
      <code
        title={text}
        className="truncate font-mono text-[11px] tabular-nums text-ink-dim"
      >
        {truncate ? middleTruncate(text) : text}
      </code>
      {copyable && (
        <button
          type="button"
          onClick={copy}
          aria-label={copied ? "Copied" : `Copy ${text}`}
          className="shrink-0 cursor-pointer rounded-xs p-0.5 text-ink-muted transition-colors duration-150 hover:text-accent"
        >
          {copied ? (
            <Check aria-hidden size={11} className="text-ok" />
          ) : (
            <Copy aria-hidden size={11} />
          )}
        </button>
      )}
    </span>
  );
};

interface JsonPreviewProps {
  value: unknown;
  // Caps the rendered height; the block scrolls beyond it.
  maxHeight?: string;
  className?: string;
}

/** Read-only pretty-printed JSON for config snapshots and raw payloads. */
export const JsonPreview: React.FC<JsonPreviewProps> = ({
  value,
  maxHeight = "18rem",
  className,
}) => {
  const text = React.useMemo(() => {
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      // Circular or otherwise non-serialisable input — say so rather than
      // rendering "[object Object]".
      return "// value could not be serialised";
    }
  }, [value]);

  return (
    <pre
      style={{ maxHeight }}
      className={cx(
        "overflow-auto rounded-sm border border-line bg-surface-input p-2",
        "font-mono text-[11px] leading-relaxed text-ink-dim",
        className
      )}
    >
      {text}
    </pre>
  );
};

export interface KeyValueEntry {
  label: string;
  value: React.ReactNode;
  // Renders the value with CodeValue instead of as plain text.
  mono?: boolean;
}

/** Compact definition list for metadata blocks. */
export const KeyValueList: React.FC<{
  entries: KeyValueEntry[];
  className?: string;
}> = ({ entries, className }) => (
  <dl
    className={cx(
      "grid grid-cols-[minmax(6rem,auto)_1fr] gap-x-3 gap-y-1",
      className
    )}
  >
    {entries.map((entry) => (
      <React.Fragment key={entry.label}>
        <dt className="truncate text-[11px] text-ink-muted">{entry.label}</dt>
        <dd className="min-w-0 text-[11px] text-ink">
          {entry.mono && typeof entry.value !== "object" ? (
            <CodeValue value={String(entry.value)} />
          ) : (
            entry.value
          )}
        </dd>
      </React.Fragment>
    ))}
  </dl>
);
