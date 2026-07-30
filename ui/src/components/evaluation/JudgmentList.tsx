import React from "react";
import { Trash2 } from "lucide-react";
import { Judgment, RelevanceGrade } from "../../api/evaluation";
import { EmptyState, IconButton, Select, TextInput, cx } from "../ui";
import { GRADE_ORDER, GRADE_RULE, GRADE_SHORT, GRADE_SWATCH } from "./grades";

interface Props {
  judgments: Judgment[];
  onChangeGrade: (judgment: Judgment, grade: RelevanceGrade) => void;
  onChangeNote: (judgment: Judgment, note: string) => void;
  onRemove: (judgment: Judgment) => void;
  // Jumps the reader to the document a passage was marked in.
  onOpenDocument?: (documentId: string) => void;
  busy: boolean;
}

/**
 * The ground truth marked for the open query.
 *
 * Grade and note are editable in place; the span is not. Moving a span is a new
 * annotation decision, and silently rewriting it would invalidate any completed
 * run that already scored against the original range.
 */
const JudgmentList: React.FC<Props> = ({
  judgments,
  onChangeGrade,
  onChangeNote,
  onRemove,
  onOpenDocument,
  busy,
}) => {
  if (judgments.length === 0) {
    return (
      <EmptyState
        size="inline"
        title="No passages marked yet"
        description="Select text in the document above, then choose a relevance grade."
      />
    );
  }

  return (
    <ul className="divide-y divide-line">
      {judgments.map((judgment) => (
        <li key={judgment.id} className="flex flex-col gap-1.5 px-3 py-2">
          <blockquote
            className={cx(
              "border-l-2 pl-2.5 text-sm break-words text-ink-dim",
              GRADE_RULE[judgment.grade],
            )}
          >
            {judgment.quote.length > 300
              ? `${judgment.quote.slice(0, 300)}…`
              : judgment.quote}
          </blockquote>

          <div className="flex flex-wrap items-center gap-1.5">
            <span
              aria-hidden
              className={cx(
                "h-2 w-2 shrink-0 rounded-xs",
                GRADE_SWATCH[judgment.grade],
              )}
            />
            <Select
              aria-label="Relevance grade"
              className="w-32"
              disabled={busy}
              value={String(judgment.grade)}
              options={GRADE_ORDER.map((grade) => ({
                value: String(grade),
                label: GRADE_SHORT[grade],
              }))}
              onChange={(e) =>
                onChangeGrade(judgment, Number(e.target.value) as RelevanceGrade)
              }
            />
            <TextInput
              aria-label="Note"
              defaultValue={judgment.note}
              placeholder="Add a note…"
              disabled={busy}
              className="min-w-24 flex-1"
              // Committed on blur so every keystroke is not a request.
              onBlur={(e) => {
                if (e.target.value !== judgment.note) {
                  onChangeNote(judgment, e.target.value);
                }
              }}
            />
            <IconButton
              variant="ghost"
              label="Remove marked passage"
              disabled={busy}
              onClick={() => onRemove(judgment)}
              icon={<Trash2 size={12} />}
              className="text-danger"
            />
          </div>

          <p className="type-meta text-ink-muted">
            <span className="font-mono tabular-nums">
              chars {judgment.startOffset}–{judgment.endOffset}
            </span>
            {onOpenDocument && (
              <>
                {" · "}
                <button
                  type="button"
                  onClick={() => onOpenDocument(judgment.documentId)}
                  className="cursor-pointer text-accent transition-colors duration-150 hover:underline"
                >
                  open document
                </button>
              </>
            )}
          </p>
        </li>
      ))}
    </ul>
  );
};

export default JudgmentList;
