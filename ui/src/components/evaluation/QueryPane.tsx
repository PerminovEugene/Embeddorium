import React, { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import {
  EvaluationCase,
  SearchQuery,
  fetchSearchQueries,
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
    fetchSearchQueries(true)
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
          className="min-w-0 flex-1 rounded-lg border border-emd-border/25 bg-white px-3 py-2 text-sm text-emd-text outline-none focus:border-emd-primary"
        />
        <button
          type="submit"
          disabled={busy || !queryText.trim()}
          className="cursor-pointer rounded-lg bg-emd-accent px-4 py-2 text-sm font-semibold text-emd-button-text transition-colors hover:bg-emd-primary disabled:opacity-50"
        >
          + Add query
        </button>
        <button
          type="button"
          onClick={() => setShowLibrary((v) => !v)}
          className="cursor-pointer rounded-lg border border-emd-border/25 px-3 py-2 text-sm text-emd-text/70 transition-colors hover:text-emd-primary"
        >
          {showLibrary ? "Hide" : "Reuse"} a saved query
        </button>
      </form>

      {showLibrary && (
        <ul className="mt-3 grid max-h-48 grid-cols-1 gap-1 overflow-auto rounded-lg border border-emd-border/25 bg-emd-background/5 p-2 sm:grid-cols-2 xl:grid-cols-3">
          {library.length === 0 && (
            <li className="text-xs text-emd-placeholder">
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
                className="w-full cursor-pointer truncate rounded px-2 py-1 text-left text-xs text-emd-text/80 hover:bg-emd-primary/10 disabled:opacity-40"
              >
                {query.label ?? query.text}
                {alreadyUsed.has(query.id) && " (already added)"}
              </button>
            </li>
          ))}
        </ul>
      )}

      {cases.length === 0 ? (
        <p className="mt-4 text-sm text-emd-placeholder">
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
                    ? "border-emd-primary/60 bg-emd-primary/10"
                    : "border-emd-border/25 hover:border-emd-primary/40"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelect(evaluationCase.id)}
                  className="flex-1 cursor-pointer px-4 py-3 text-left"
                >
                  <span className="block text-sm text-emd-text">
                    {evaluationCase.queryText}
                  </span>
                  <span className="mt-1 flex items-center gap-2 text-xs">
                    {/* Annotation status per query, so progress is visible at a glance. */}
                    {evaluationCase.noRelevantPassage ? (
                      <span className="text-slate-500">
                        No answer in dataset
                      </span>
                    ) : evaluationCase.judgments.length > 0 ? (
                      <span className="text-emerald-600">
                        {evaluationCase.judgments.length} passage
                        {evaluationCase.judgments.length === 1 ? "" : "s"}
                      </span>
                    ) : (
                      <span className="text-amber-600">Not annotated</span>
                    )}
                  </span>
                </button>

                {selected && (
                  <div className="flex flex-wrap gap-2 px-4 pb-3 text-xs">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onToggleNoAnswer(evaluationCase)}
                      className="cursor-pointer rounded border border-emd-border/25 px-2 py-1 text-emd-text/70 hover:text-emd-primary disabled:opacity-50"
                    >
                      {evaluationCase.noRelevantPassage
                        ? "Clear 'no answer'"
                        : "Mark 'no answer in dataset'"}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onDelete(evaluationCase)}
                      className="cursor-pointer rounded border border-red-500/40 px-2 py-1 text-red-600 hover:bg-red-500/10 disabled:opacity-50"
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
