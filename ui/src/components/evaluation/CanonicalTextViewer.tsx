import React, { useCallback, useMemo, useRef, useState } from "react";
import { Judgment, RelevanceGrade, GRADE_LABELS } from "../../api/evaluation";

/**
 * Renders canonical parsed document text and turns a browser text selection
 * into canonical character offsets.
 *
 * ## Why this component is written the way it is
 *
 * The entire annotation workflow rests on one equivalence: an offset the
 * browser computes must equal an offset the backend computes over the same
 * string. Everything here protects that.
 *
 * - The text is rendered inside a `<pre>` with `whitespace-pre-wrap`. No
 *   Markdown, no HTML interpretation, no `trim()`, no newline rewriting, no
 *   collapsing of runs of spaces. React escapes text content for display, but
 *   escaping is a rendering concern that never changes the string's `length`
 *   or its indices — which is exactly the property required.
 *
 * - Offsets are **never** derived by searching the rendered string or by
 *   counting from the container. Each rendered segment carries its own
 *   canonical `data-start`, and a selection offset is
 *   `segmentStart + offsetWithinSegment`. That keeps the mapping correct even
 *   though highlights split the text into many nodes, and even when the viewer
 *   is showing a *window* of a large document (the window's absolute start is
 *   baked into every segment's `data-start`).
 *
 * - Every segment is guaranteed to contain exactly one text node, so
 *   `Selection.anchorOffset` — which is relative to a text node — can be added
 *   to `data-start` without ambiguity.
 *
 * A note on Unicode: JavaScript string indices are UTF-16 code units while
 * Python's are code points, so a non-BMP character (an emoji, say) counts as 2
 * in the browser and 1 on the server. The backend re-reads the canonical slice
 * and rejects a mismatch against `expectedQuote`, so such a case fails loudly at
 * annotation time rather than silently storing a wrong span.
 */

interface Props {
  // Canonical text (or a window of it), exactly as returned by the API.
  content: string;
  // Canonical offset of `content[0]`. Non-zero when showing a window.
  windowStart: number;
  // Existing judgments for the selected query in this document.
  judgments: Judgment[];
  // Called with absolute canonical offsets and the exact selected text.
  onMarkPassage: (selection: {
    startOffset: number;
    endOffset: number;
    quote: string;
    grade: RelevanceGrade;
  }) => void;
  onSelectJudgment?: (judgment: Judgment) => void;
  disabled?: boolean;
}

interface Segment {
  start: number;
  end: number;
  text: string;
  judgment: Judgment | null;
}

const GRADE_STYLES: Record<RelevanceGrade, string> = {
  3: "bg-emerald-400/30 border-b-2 border-emerald-400",
  2: "bg-amber-400/30 border-b-2 border-amber-400",
  1: "bg-sky-400/30 border-b-2 border-sky-400",
};

/**
 * Split the window into non-overlapping segments, marking judged ranges.
 *
 * Judgments are clipped to the window and sorted; overlapping judgments are
 * resolved by letting the earlier one win the contested characters, so the
 * output is always a clean partition (a segment can never be rendered twice,
 * which would duplicate text and corrupt every offset after it).
 */
function buildSegments(
  content: string,
  windowStart: number,
  judgments: Judgment[],
): Segment[] {
  const windowEnd = windowStart + content.length;
  const clipped = judgments
    .filter((j) => j.endOffset > windowStart && j.startOffset < windowEnd)
    .map((j) => ({
      judgment: j,
      start: Math.max(j.startOffset, windowStart),
      end: Math.min(j.endOffset, windowEnd),
    }))
    .sort((a, b) => a.start - b.start);

  const segments: Segment[] = [];
  let cursor = windowStart;

  for (const item of clipped) {
    if (item.end <= cursor) continue; // fully swallowed by an earlier judgment
    const start = Math.max(item.start, cursor);
    if (start > cursor) {
      segments.push({
        start: cursor,
        end: start,
        text: content.slice(cursor - windowStart, start - windowStart),
        judgment: null,
      });
    }
    segments.push({
      start,
      end: item.end,
      text: content.slice(start - windowStart, item.end - windowStart),
      judgment: item.judgment,
    });
    cursor = item.end;
  }

  if (cursor < windowEnd) {
    segments.push({
      start: cursor,
      end: windowEnd,
      text: content.slice(cursor - windowStart),
      judgment: null,
    });
  }
  return segments;
}

/** Absolute canonical offset for a (node, offset) pair inside the viewer. */
function canonicalOffset(
  root: HTMLElement,
  node: Node | null,
  offsetInNode: number,
): number | null {
  if (!node) return null;
  const element =
    node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement);
  if (!element || !root.contains(element)) return null;

  const segment = element.closest("[data-start]") as HTMLElement | null;
  if (!segment) return null;

  const segmentStart = Number(segment.dataset.start);
  if (Number.isNaN(segmentStart)) return null;
  return segmentStart + offsetInNode;
}

const CanonicalTextViewer: React.FC<Props> = ({
  content,
  windowStart,
  judgments,
  onMarkPassage,
  onSelectJudgment,
  disabled = false,
}) => {
  const rootRef = useRef<HTMLPreElement>(null);
  const [pending, setPending] = useState<{
    startOffset: number;
    endOffset: number;
    quote: string;
  } | null>(null);

  const segments = useMemo(
    () => buildSegments(content, windowStart, judgments),
    [content, windowStart, judgments],
  );

  const handleMouseUp = useCallback(() => {
    if (disabled) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !rootRef.current) {
      setPending(null);
      return;
    }

    const anchor = canonicalOffset(
      rootRef.current,
      selection.anchorNode,
      selection.anchorOffset,
    );
    const focus = canonicalOffset(
      rootRef.current,
      selection.focusNode,
      selection.focusOffset,
    );
    if (anchor === null || focus === null) {
      setPending(null);
      return;
    }

    // A selection can be made right-to-left, so order the endpoints rather than
    // assuming anchor precedes focus.
    const startOffset = Math.min(anchor, focus);
    const endOffset = Math.max(anchor, focus);
    if (endOffset <= startOffset) {
      setPending(null);
      return;
    }

    // The quote is sliced from the same canonical string the offsets index, and
    // sent to the server for verification — never reconstructed from the DOM,
    // which would reintroduce every rendering artefact this design avoids.
    const quote = content.slice(
      startOffset - windowStart,
      endOffset - windowStart,
    );
    if (!quote.trim()) {
      setPending(null);
      return;
    }

    setPending({ startOffset, endOffset, quote });
  }, [content, windowStart, disabled]);

  const confirm = (grade: RelevanceGrade) => {
    if (!pending) return;
    onMarkPassage({ ...pending, grade });
    setPending(null);
    window.getSelection()?.removeAllRanges();
  };

  return (
    <div className="relative">
      {pending && (
        <div className="sticky top-0 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-emd-primary/40 bg-emd-background/95 px-4 py-3 shadow-lg backdrop-blur">
          <span className="text-sm text-emd-panel/80">
            Mark as relevant
            <span className="ml-2 text-xs text-emd-panel/50">
              {pending.endOffset - pending.startOffset} chars @{" "}
              {pending.startOffset}–{pending.endOffset}
            </span>
          </span>
          <div className="flex gap-2">
            {([3, 2, 1] as RelevanceGrade[]).map((grade) => (
              <button
                key={grade}
                type="button"
                onClick={() => confirm(grade)}
                className="cursor-pointer rounded-lg bg-emd-accent px-3 py-1.5 text-xs font-semibold text-emd-button-text transition-colors hover:bg-emd-primary"
              >
                {GRADE_LABELS[grade]}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPending(null)}
              className="cursor-pointer rounded-lg px-3 py-1.5 text-xs text-emd-panel/60 hover:text-emd-panel"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <pre
        ref={rootRef}
        onMouseUp={handleMouseUp}
        // whitespace-pre-wrap preserves newlines and runs of spaces exactly as
        // the canonical text has them, while still wrapping long lines. Any
        // other whitespace treatment would make what the user selects differ
        // from what the offsets describe.
        // The reading surface stays deliberately dark: the grade highlights and
        // the selection toolbar are tinted for a dark backdrop, and an inset
        // panel separates "text being annotated" from the card around it.
        className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-emd-border bg-emd-background p-4 font-mono text-sm leading-relaxed text-emd-panel/90 selection:bg-emd-primary/40"
      >
        {segments.map((segment) => {
          if (!segment.judgment) {
            return (
              <span key={segment.start} data-start={segment.start}>
                {segment.text}
              </span>
            );
          }
          const judgment = segment.judgment;
          return (
            <span
              key={`${segment.start}-${judgment.id}`}
              data-start={segment.start}
              title={`${judgment.gradeLabel}${judgment.note ? ` — ${judgment.note}` : ""}`}
              onClick={() => onSelectJudgment?.(judgment)}
              className={`cursor-pointer rounded-sm ${GRADE_STYLES[judgment.grade]}`}
            >
              {segment.text}
            </span>
          );
        })}
      </pre>
    </div>
  );
};

export default CanonicalTextViewer;
