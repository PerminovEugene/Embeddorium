import React, { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { BookMarked, Plus, Trash2 } from "lucide-react";
import {
  EvaluationCase,
  SearchQuery,
  fetchAllSearchQueries,
} from "../../api/evaluation";
import {
  Badge,
  Button,
  EmptyState,
  IconButton,
  Panel,
  PanelBody,
  PanelHeader,
  SearchInput,
  TextInput,
  cx,
} from "../ui";

interface Props {
  cases: EvaluationCase[];
  selectedCaseId: string | null;
  onSelect: (caseId: string) => void;
  onAdd: (payload: { queryId?: string; queryText?: string }) => void;
  onDelete: (evaluationCase: EvaluationCase) => void;
  onToggleNoAnswer: (evaluationCase: EvaluationCase) => void;
  busy: boolean;
}

type Progress = "annotated" | "no-answer" | "todo";

const progressOf = (c: EvaluationCase): Progress =>
  c.judgments.length > 0
    ? "annotated"
    : c.noRelevantPassage
      ? "no-answer"
      : "todo";

/**
 * Column 1: the set's queries, and how far each one is annotated.
 *
 * This is the workspace's spine — every other column answers "for *this*
 * query", so it stays visible at all times and reports progress per row. The
 * question a half-finished benchmark is scanned for is "what have I not done
 * yet", and that has to be answerable without opening anything.
 *
 * A query created here is a first-class, reusable Search Query either way, so
 * it stays usable in the Search Lab and in search comparison.
 */
const QueryPane: React.FC<Props> = ({
  cases,
  selectedCaseId,
  onSelect,
  onAdd,
  onDelete,
  onToggleNoAnswer,
  busy,
}) => {
  const { register, handleSubmit, reset, watch } = useForm<{
    queryText: string;
  }>({ defaultValues: { queryText: "" } });
  const draft = watch("queryText");

  const [library, setLibrary] = useState<SearchQuery[]>([]);
  const [showLibrary, setShowLibrary] = useState(false);
  const [filter, setFilter] = useState("");

  useEffect(() => {
    if (!showLibrary) return;
    fetchAllSearchQueries(true)
      .then(setLibrary)
      .catch((err) => console.error("Failed to load saved queries:", err));
  }, [showLibrary]);

  const alreadyUsed = useMemo(
    () => new Set(cases.map((c) => c.queryId)),
    [cases],
  );

  // Filtered here rather than server-side: a set's queries are a hand-written
  // list of tens, all of them already loaded.
  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return cases;
    return cases.filter((c) => c.queryText.toLowerCase().includes(needle));
  }, [cases, filter]);

  const remaining = cases.filter((c) => progressOf(c) === "todo").length;

  const submit = handleSubmit(({ queryText }) => {
    if (!queryText.trim()) return;
    onAdd({ queryText: queryText.trim() });
    reset({ queryText: "" });
  });

  return (
    <Panel className="flex min-h-0 flex-col">
      <PanelHeader
        title="Queries"
        description={
          cases.length === 0
            ? "The information needs this set benchmarks"
            : `${cases.length - remaining} of ${cases.length} annotated`
        }
        actions={
          remaining > 0 && (
            <Badge tone="warn" mono>
              {remaining} to do
            </Badge>
          )
        }
      />

      <PanelBody padding="none" className="flex min-h-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-col gap-2 border-b border-line p-2">
          <form onSubmit={submit} className="flex items-center gap-1.5">
            <TextInput
              {...register("queryText")}
              placeholder="Add a query…"
              aria-label="New query text"
              disabled={busy}
              className="min-w-0 flex-1"
            />
            <Button
              type="submit"
              variant="primary"
              disabled={busy || !draft.trim()}
              icon={<Plus size={12} />}
              aria-label="Add query"
            />
          </form>

          <button
            type="button"
            onClick={() => setShowLibrary((v) => !v)}
            aria-expanded={showLibrary}
            className="flex cursor-pointer items-center gap-1.5 self-start text-xs text-ink-muted transition-colors duration-150 hover:text-accent"
          >
            <BookMarked size={11} aria-hidden />
            {showLibrary ? "Hide saved queries" : "Reuse a saved query"}
          </button>

          {showLibrary && (
            <ul className="flex max-h-[var(--scroll-sm)] flex-col overflow-y-auto rounded-sm border border-line bg-surface-input p-1">
              {library.length === 0 ? (
                <li className="type-meta px-1.5 py-1 text-ink-muted">
                  No saved queries yet.
                </li>
              ) : (
                library.map((query) => {
                  const used = alreadyUsed.has(query.id);
                  return (
                    <li key={query.id}>
                      <button
                        type="button"
                        // One case per information need per benchmark, so a
                        // query already in this set cannot be added twice.
                        disabled={busy || used}
                        onClick={() => onAdd({ queryId: query.id })}
                        title={query.text}
                        className={cx(
                          "w-full cursor-pointer truncate rounded-xs px-1.5 py-1 text-left text-xs",
                          "text-ink-dim transition-colors duration-150",
                          "hover:bg-surface-raised hover:text-ink",
                          "disabled:cursor-not-allowed disabled:text-ink-muted/60",
                        )}
                      >
                        {query.label ?? query.text}
                        {used && " · added"}
                      </button>
                    </li>
                  );
                })
              )}
            </ul>
          )}

          {cases.length > 6 && (
            <SearchInput
              value={filter}
              onValueChange={setFilter}
              placeholder="Filter queries…"
              aria-label="Filter queries"
            />
          )}
        </div>

        {visible.length === 0 ? (
          <EmptyState
            size="inline"
            title={filter.trim() ? "No matching queries" : "No queries yet"}
            description={
              filter.trim()
                ? "Try a different filter."
                : "Add the first information need above, then mark the passages that answer it."
            }
          />
        ) : (
          <ul className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {visible.map((evaluationCase) => {
              const selected = evaluationCase.id === selectedCaseId;
              const progress = progressOf(evaluationCase);
              return (
                <li key={evaluationCase.id} className="mb-1 last:mb-0">
                  <div
                    role="button"
                    tabIndex={0}
                    aria-current={selected || undefined}
                    onClick={() => onSelect(evaluationCase.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelect(evaluationCase.id);
                      }
                    }}
                    className={cx(
                      "cursor-pointer rounded-sm border px-2 py-1.5 outline-none",
                      "transition-colors duration-150",
                      "focus-visible:ring-2 focus-visible:ring-accent/40",
                      selected
                        ? "border-accent bg-surface-input ring-2 ring-accent/40"
                        : "border-transparent hover:border-line hover:bg-surface-input",
                    )}
                  >
                    <p
                      className={cx(
                        "text-sm",
                        selected ? "text-ink" : "text-ink-dim",
                      )}
                    >
                      {evaluationCase.queryText}
                    </p>

                    <p className="type-meta mt-0.5 flex items-center gap-1.5">
                      <span
                        aria-hidden
                        className={cx(
                          "h-1.5 w-1.5 shrink-0 rounded-full",
                          progress === "annotated"
                            ? "bg-ok"
                            : progress === "no-answer"
                              ? "bg-ink-muted"
                              : "bg-warn",
                        )}
                      />
                      <span
                        className={cx(
                          progress === "annotated"
                            ? "text-ok"
                            : progress === "no-answer"
                              ? "text-ink-muted"
                              : "text-warn",
                        )}
                      >
                        {progress === "annotated"
                          ? `${evaluationCase.judgments.length} passage${
                              evaluationCase.judgments.length === 1 ? "" : "s"
                            }`
                          : progress === "no-answer"
                            ? "No answer in dataset"
                            : "Not annotated"}
                      </span>
                    </p>

                    {/* Row actions appear only on the open query: they are
                        destructive or state-changing, and a set of them on
                        every row would compete with the list itself. */}
                    {selected && (
                      <div className="mt-1.5 flex items-center gap-1">
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleNoAnswer(evaluationCase);
                          }}
                        >
                          {evaluationCase.noRelevantPassage
                            ? "Clear “no answer”"
                            : "No answer in dataset"}
                        </Button>
                        <IconButton
                          variant="ghost"
                          label={`Remove query “${evaluationCase.queryText}”`}
                          disabled={busy}
                          onClick={(e) => {
                            e.stopPropagation();
                            onDelete(evaluationCase);
                          }}
                          icon={<Trash2 size={12} />}
                          className="ml-auto text-danger"
                        />
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </PanelBody>
    </Panel>
  );
};

export default QueryPane;
