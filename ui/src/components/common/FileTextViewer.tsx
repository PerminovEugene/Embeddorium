import React from "react";
import { cx } from "../ui";

interface FileTextSurfaceProps
  extends React.HTMLAttributes<HTMLPreElement> {
  children: React.ReactNode;
}

/**
 * Shared plain-text reading surface.
 *
 * Evaluation uses this for canonical text whose exact whitespace and offsets
 * matter; the Dataset artifact viewer uses the same surface for raw and parsed
 * files. Callers own any highlighting or selection behavior inside it.
 *
 * Deliberately carries no height cap of its own. Its two callers sit in
 * different layouts — one inside a panel that already bounds it, one in a
 * page that scrolls — and a cap baked in here was wrong in the first of them,
 * producing a scrollbar inside a scrollbar. Pass the bound that suits the
 * surrounding layout via `className`.
 */
export const FileTextSurface = React.forwardRef<
  HTMLPreElement,
  FileTextSurfaceProps
>(({ children, className, ...rest }, ref) => (
  <pre
    ref={ref}
    className={cx(
      "overflow-auto whitespace-pre-wrap break-words rounded-md",
      "border border-line bg-surface-app p-3 font-mono text-sm leading-relaxed",
      "text-ink selection:bg-accent/40",
      className,
    )}
    {...rest}
  >
    {children}
  </pre>
));
FileTextSurface.displayName = "FileTextSurface";

export const FileTextViewer: React.FC<{ content: string; className?: string }> = ({
  content,
  className,
}) => <FileTextSurface className={className}>{content}</FileTextSurface>;
