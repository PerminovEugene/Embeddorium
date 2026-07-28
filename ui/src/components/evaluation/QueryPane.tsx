import React, { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import {
  EvaluationCase,
  SearchQuery,
  fetchAllSearchQueries,
} from "../../api/evaluation";
import Card from "../common/Card";

interface Props {
  cases: EvaluationCase[];
  selectedCaseId: string | null;
  onSelect: (caseId: string) => void;
  onAdd: (payload: { queryId?: string; queryText?: string }) => void;
  onDelete: (evaluationCase: EvaluationCase) => void;
  onToggleNoAnswer: (evaluationCase: EvaluationCase) => void;
  busy: boolean;
}

// Top section: the set's Search Queries and their annotation status.
//
// A query can be reused from the shared library or written inline; either way
// it becomes a first-class SearchQuery, so the same query stays usable in
// interactive Search and Search Comparison.
const QueryPane: React.FC<Props> = ({
  cases,
  selectedCaseId,
  onSelect,
  onAdd,
  onDelete,
  onToggleNoAnswer,
  busy,
}) => {
  const { register, handleSubmit, reset, watch } = useForm<{ queryText: string }>({
    defaultValues: { queryText: "" },
  });
  const queryText = watch("queryText");
  const [library, setLibrary] = useState<SearchQuery[]>([]);
  const [showLibrary, setShowLibrary] = useState(false);

  useEffect(() => {
    if (!showLibrary) return;
    fetchAllSearchQueries(true)
      .then(setLibrary)
      .catch((err) => console.error("Failed to load saved queries:", err));
  }, [showLibrary]);

  const alreadyUsed = new Set(cases.map((c) => c.queryId));

  const submit = handleSubmit(({ queryText: text }) => {
    if (!text.trim()) return;
    onAdd({ queryText: text.trim() });
    reset({ queryText: "" });
  });

  return (
    <Card title="Search queries">
      {/* Full-width row: adding a query is the entry point to everything below. */}
      <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
        <input
          {...register("queryText")}
          placeholder="Add a query…"
          disabled={busy}
          className="min-w-0 flex-1 rounded-lg border border-line/25 bg-surface-input px-3 py-2 text-sm text-ink outline-none focus:border-accent"
        />
        <button
          type="submit"
          disabled={busy || !queryText.trim()}
          className="cursor-pointer rounded-lg border border-accent/40 bg-accent/15 px-4 py-2 text-sm font-semibold text-accent transition-colors hover:bg-accent/25 disabled:opacity-50"
        >
          + Add query
        </button>
        <button
          type="button"
          onClick={() => setShowLibrary((v) => !v)}
          className="cursor-pointer rounded-lg border border-line/25 px-3 py-2 text-sm text-ink/70 transition-colors hover:text-accent"
        >
          {showLibrary ? "Hide" : "Reuse"} a saved query
        </button>
      </form>

      {showLibrary && (
        <ul className="mt-3 grid max-h-48 grid-cols-1 gap-1 overflow-auto rounded-lg border border-line/25 bg-surface-app/5 p-2 sm:grid-cols-2 xl:grid-cols-3">
          {library.length === 0 && (
            <li className="text-xs text-ink-muted">
              No saved queries yet.
            </li>
          )}
          {library.map((query) => (
            <li key={query.id}>
              <button
                type="button"
                // A query already in this set cannot be added twice: one case
                // per information need per benchmark.
                disabled={busy || alreadyUsed.has(query.id)}
                onClick={() => onAdd({ queryId: query.id })}
                className="w-full cursor-pointer truncate rounded px-2 py-1 text-left text-xs text-ink/80 hover:bg-accent/10 disabled:opacity-40"
              >
                {query.label ?? query.text}
                {alreadyUsed.has(query.id) && " (already added)"}
              </button>
            </li>
          ))}
        </ul>
      )}

      {cases.length === 0 ? (
        <p className="mt-4 text-sm text-ink-muted">
          No queries yet. Add the first information need above.
        </p>
      ) : (
        <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {cases.map((evaluationCase) => {
            const selected = evaluationCase.id === selectedCaseId;
            return (
              <li
                key={evaluationCase.id}
                className={`flex flex-col overflow-hidden rounded-xl border transition-colors ${
                  selected
                    ? "border-accent/60 bg-accent/10"
                    : "border-line/25 hover:border-accent/40"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelect(evaluationCase.id)}
                  className="flex-1 cursor-pointer px-4 py-3 text-left"
                >
                  <span className="block text-sm text-ink">
                    {evaluationCase.queryText}
                  </span>
                  <span className="mt-1 flex items-center gap-2 text-xs">
                    {/* Annotation status per query, so progress is visible at a glance. */}
                    {evaluationCase.noRelevantPassage ? (
                      <span className="text-ink-muted">
                        No answer in dataset
                      </span>
                    ) : evaluationCase.judgments.length > 0 ? (
                      <span className="text-ok">
                        {evaluationCase.judgments.length} passage
                        {evaluationCase.judgments.length === 1 ? "" : "s"}
                      </span>
                    ) : (
                      <span className="text-warn">Not annotated</span>
                    )}
                  </span>
                </button>

                {selected && (
                  <div className="flex flex-wrap gap-2 px-4 pb-3 text-xs">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onToggleNoAnswer(evaluationCase)}
                      className="cursor-pointer rounded border border-line/25 px-2 py-1 text-ink/70 hover:text-accent disabled:opacity-50"
                    >
                      {evaluationCase.noRelevantPassage
                        ? "Clear 'no answer'"
                        : "Mark 'no answer in dataset'"}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onDelete(evaluationCase)}
                      className="cursor-pointer rounded border border-danger/40 px-2 py-1 text-danger hover:bg-danger/10 disabled:opacity-50"
                    >
                      Remove query
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
};

export default QueryPane;
