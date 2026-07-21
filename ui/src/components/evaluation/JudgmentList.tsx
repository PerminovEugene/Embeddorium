import React from "react";
import { Judgment, RelevanceGrade } from "../../api/evaluation";
import Card from "../common/Card";

interface Props {
  judgments: Judgment[];
  onChangeGrade: (judgment: Judgment, grade: RelevanceGrade) => void;
  onChangeNote: (judgment: Judgment, note: string) => void;
  onRemove: (judgment: Judgment) => void;
  busy: boolean;
}

// The ground-truth passages marked for the selected query.
//
// Grade and note are editable in place; the span itself is not. Moving a span
// is a new annotation decision, and silently rewriting it would invalidate any
// completed run that already scored against the original range.
const JudgmentList: React.FC<Props> = ({
  judgments,
  onChangeGrade,
  onChangeNote,
  onRemove,
  busy,
}) => (
  <Card title={`Marked passages (${judgments.length})`} padding="tight">
    {judgments.length === 0 ? (
      <p className="p-4 text-sm text-emd-placeholder">
        No passages marked yet for this query.
      </p>
    ) : (
      <ul className="divide-y divide-emd-border/15">
        {judgments.map((judgment) => (
          <li key={judgment.id} className="flex flex-col gap-2 p-3">
            <blockquote className="border-l-2 border-emd-primary/50 pl-3 text-sm break-words text-emd-text/80">
              {judgment.quote.length > 300
                ? `${judgment.quote.slice(0, 300)}…`
                : judgment.quote}
            </blockquote>
            <div className="flex flex-wrap items-center gap-2 text-xs text-emd-placeholder">
              <span>
                chars {judgment.startOffset}–{judgment.endOffset}
              </span>
              <select
                value={judgment.grade}
                disabled={busy}
                onChange={(e) =>
                  onChangeGrade(judgment, Number(e.target.value) as RelevanceGrade)
                }
                className="rounded border border-emd-border/25 bg-white px-2 py-1 text-emd-text"
              >
                <option value={3}>Highly relevant</option>
                <option value={2}>Relevant</option>
                <option value={1}>Partially relevant</option>
              </select>
              <input
                defaultValue={judgment.note}
                placeholder="Add a note…"
                disabled={busy}
                // Committed on blur so every keystroke is not a request.
                onBlur={(e) => {
                  if (e.target.value !== judgment.note) {
                    onChangeNote(judgment, e.target.value);
                  }
                }}
                className="min-w-32 flex-1 rounded border border-emd-border/25 bg-white px-2 py-1 text-emd-text"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => onRemove(judgment)}
                className="cursor-pointer text-red-600 hover:text-red-700 disabled:opacity-50"
              >
                Remove
              </button>
            </div>
          </li>
        ))}
      </ul>
    )}
  </Card>
);

export default JudgmentList;
