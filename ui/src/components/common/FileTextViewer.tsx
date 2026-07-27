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
 */
export const FileTextSurface = React.forwardRef<
  HTMLPreElement,
  FileTextSurfaceProps
>(({ children, className, ...rest }, ref) => (
  <pre
    ref={ref}
    className={cx(
      "max-h-[70vh] overflow-auto whitespace-pre-wrap break-words rounded-xl",
      "border border-line bg-surface-app p-4 font-mono text-sm leading-relaxed",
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
