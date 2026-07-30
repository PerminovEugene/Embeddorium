import React from "react";
import { EvaluationCase, Judgment, RelevanceGrade } from "../../api/evaluation";
import { EmptyState, Panel, PanelBody, PanelHeader, cx } from "../ui";
import CanonicalTextViewer from "./CanonicalTextViewer";
import JudgmentList from "./JudgmentList";
import { GRADE_ORDER, GRADE_SHORT, GRADE_SWATCH } from "./grades";

interface DocumentWindow {
  content: string;
  start: number;
  length: number;
  truncated: boolean;
}

interface Props {
  selectedCase: EvaluationCase | null;
  selectedDocumentId: string | null;
  documentWindow: DocumentWindow | null;
  // Judgments for the open query *in the open document* — what the viewer
  // highlights.
  visibleJudgments: Judgment[];
  onMarkPassage: (selection: {
    startOffset: number;
    endOffset: number;
    quote: string;
    grade: RelevanceGrade;
  }) => void;
  onChangeGrade: (judgment: Judgment, grade: RelevanceGrade) => void;
  onChangeNote: (judgment: Judgment, note: string) => void;
  onRemoveJudgment: (judgment: Judgment) => void;
  onOpenDocument: (documentId: string) => void;
  busy: boolean;
}

/**
 * Column 3: read the document, mark what answers the query, review what was
 * marked.
 *
 * The reader and the list of marked passages share this column deliberately:
 * grading and annotating a passage is a judgement made *about text that is on
 * screen*, and the two used to be separated by the full height of the reader,
 * so checking an earlier decision meant scrolling away from the thing being
 * decided.
 *
 * Both empty states are instructions rather than apologies — this pane is
 * blank exactly when the user has not yet made the choice that fills it.
 */
const AnnotationPane: React.FC<Props> = ({
  selectedCase,
  selectedDocumentId,
  documentWindow,
  visibleJudgments,
  onMarkPassage,
  onChangeGrade,
  onChangeNote,
  onRemoveJudgment,
  onOpenDocument,
  busy,
}) => {
  const reading = Boolean(selectedCase && selectedDocumentId && documentWindow);

  return (
  <div className="flex min-h-0 flex-col gap-3">
    {/* The reader only claims the column's height once there is a document in
        it. Stretching an empty state to three-fifths of the screen would push
        the marked passages — the only thing on screen with content at that
        point — into a strip at the bottom. */}
    <Panel
      className={cx(
        "flex min-h-0 flex-col",
        reading ? "flex-[3]" : "shrink-0",
      )}
    >
      <PanelHeader
        title={
          selectedCase ? (
            <span className="flex min-w-0 items-baseline gap-1.5">
              <span className="shrink-0 text-ink-muted">Marking for</span>
              <span className="truncate text-ink">
                {selectedCase.queryText}
              </span>
            </span>
          ) : (
            "Mark passages"
          )
        }
        description={
          documentWindow?.truncated
            ? `Showing the first ${documentWindow.content.length.toLocaleString()} of ${documentWindow.length.toLocaleString()} characters — offsets shown are absolute canonical positions.`
            : "Select any text to grade it. Offsets are computed from the canonical parsed text."
        }
        actions={<GradeLegend />}
      />

      {!selectedCase ? (
        <EmptyState
          size="inline"
          title="Select a query"
          description="Pick one from Queries, or add a new information need to annotate."
        />
      ) : !selectedDocumentId ? (
        <EmptyState
          size="inline"
          title="Choose a document"
          description="Browse the corpus under Find passages, or let a pipeline suggest where to look."
        />
      ) : !documentWindow ? (
        <EmptyState size="inline" title="Loading document…" />
      ) : (
        <PanelBody padding="none" className="flex min-h-0 flex-1 flex-col">
          <CanonicalTextViewer
            content={documentWindow.content}
            windowStart={documentWindow.start}
            judgments={visibleJudgments}
            onMarkPassage={onMarkPassage}
            disabled={busy}
          />
        </PanelBody>
      )}
    </Panel>

    {selectedCase && (
      <Panel className="flex min-h-0 flex-[2] flex-col">
        <PanelHeader
          title="Marked passages"
          description="Ground truth for this query, across every document."
          actions={
            selectedCase.judgments.length > 0 && (
              <span className="font-mono text-2xs tabular-nums text-ink-muted">
                {selectedCase.judgments.length}
              </span>
            )
          }
        />
        <PanelBody padding="none" className="min-h-0 flex-1 overflow-y-auto">
          <JudgmentList
            judgments={selectedCase.judgments}
            onChangeGrade={onChangeGrade}
            onChangeNote={onChangeNote}
            onRemove={onRemoveJudgment}
            onOpenDocument={onOpenDocument}
            busy={busy}
          />
        </PanelBody>
      </Panel>
    )}
  </div>
  );
};

/** The relevance ramp, so a highlight's shade is readable without hovering. */
const GradeLegend: React.FC = () => (
  <span className="hidden items-center gap-2 sm:flex">
    {GRADE_ORDER.map((grade) => (
      <span
        key={grade}
        className="type-meta flex items-center gap-1 text-ink-muted"
      >
        <span
          aria-hidden
          className={cx("h-2 w-2 rounded-xs", GRADE_SWATCH[grade])}
        />
        {GRADE_SHORT[grade]}
      </span>
    ))}
  </span>
);

export default AnnotationPane;
