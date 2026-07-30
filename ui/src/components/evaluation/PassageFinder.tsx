import React, { useMemo, useState } from "react";
import { Sparkles } from "lucide-react";
import { DatasetDocument } from "../../api/datasetDocuments";
import { Candidate, Judgment, RelevanceGrade } from "../../api/evaluation";
import {
  Button,
  EmptyState,
  Panel,
  PanelBody,
  PanelHeader,
  SearchInput,
  Tabs,
  cx,
} from "../ui";
import {
  GRADE_CHIP_ON,
  GRADE_ORDER,
  GRADE_RULE,
  GRADE_SHORT,
  GRADE_SWATCH,
} from "./grades";

/** A canonical span identifies a judgment, so it is the key for both sides. */
const spanKey = (documentId: string, startOffset: number, endOffset: number) =>
  `${documentId}:${startOffset}:${endOffset}`;

interface PipelineOption {
  id: string;
  name: string;
}

interface Props {
  // Browse
  documents: DatasetDocument[];
  documentTotal: number;
  documentFilter: string;
  onDocumentFilterChange: (value: string) => void;
  selectedDocumentId: string | null;
  onOpenDocument: (documentId: string) => void;
  // Documents already carrying a marked passage for the selected query.
  judgedDocumentIds: Set<string>;
  // Suggest
  pipelines: PipelineOption[];
  candidates: Candidate[];
  onSuggest: (pipelineIds: string[]) => void;
  // Resolves when the grade has been stored, so the chip that was clicked can
  // hold its own in-flight state instead of the whole column reacting.
  onAccept: (candidate: Candidate, grade: RelevanceGrade) => Promise<void>;
  // Every passage already marked for the selected query, so a suggestion whose
  // span is one of them can show the grade it carries.
  judgments: Judgment[];
  // Suggestions are per-query, so the tab is inert without one.
  hasSelectedCase: boolean;
  busy: boolean;
}

type Mode = "browse" | "suggest";

/**
 * Column 2: how to find the passage worth marking.
 *
 * Browsing the corpus and asking a pipeline for candidates were two separate
 * cards on this page, at opposite ends of a long scroll. They are the same job
 * — *find me somewhere to look* — differing only in whether the user or a
 * retriever proposes the location, so they belong in one column as two modes.
 *
 * Suggestions remain scaffolding, never provenance: accepting one stores an
 * ordinary canonical span against the Dataset document, identical to what
 * manual browsing produces. The suggesting pipeline is not recorded on the set,
 * so ground truth never inherits a dependence on the retriever that found it.
 */
const PassageFinder: React.FC<Props> = ({
  documents,
  documentTotal,
  documentFilter,
  onDocumentFilterChange,
  selectedDocumentId,
  onOpenDocument,
  judgedDocumentIds,
  pipelines,
  candidates,
  onSuggest,
  onAccept,
  judgments,
  hasSelectedCase,
  busy,
}) => {
  const [mode, setMode] = useState<Mode>("browse");
  const [selectedPipelineIds, setSelectedPipelineIds] = useState<string[]>([]);
  // Spans whose grade is being stored. Scoped to the card rather than taken
  // from the workspace-wide `busy`, which any mutation anywhere in the builder
  // raises — reading it here made every chip in the list flash on each click.
  // A set rather than one key, so two accepts in flight cannot clear each
  // other's chip and let the same span be graded twice.
  const [pendingKeys, setPendingKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const togglePipeline = (id: string) =>
    setSelectedPipelineIds((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id],
    );

  const gradeBySpan = useMemo(() => {
    const map = new Map<string, RelevanceGrade>();
    for (const judgment of judgments) {
      map.set(
        spanKey(judgment.documentId, judgment.startOffset, judgment.endOffset),
        judgment.grade,
      );
    }
    return map;
  }, [judgments]);

  const accept = async (candidate: Candidate, grade: RelevanceGrade) => {
    const key = spanKey(
      candidate.documentId,
      candidate.startOffset,
      candidate.endOffset,
    );
    setPendingKeys((prev) => new Set(prev).add(key));
    try {
      await onAccept(candidate, grade);
    } finally {
      setPendingKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  return (
    <Panel className="flex min-h-0 flex-col">
      <PanelHeader
        title="Find passages"
        description={
          mode === "browse"
            ? `${documents.length} of ${documentTotal} parsed documents`
            : "Ask an indexed pipeline where to look"
        }
      />

      <div className="shrink-0 px-2">
        <Tabs
          tabs={[
            { id: "browse", label: "Browse" },
            {
              id: "suggest",
              label: "Suggested",
              count: candidates.length || undefined,
            },
          ]}
          activeId={mode}
          onChange={(id) => setMode(id as Mode)}
        />
      </div>

      <PanelBody padding="none" className="flex min-h-0 flex-1 flex-col">
        {mode === "browse" ? (
          <>
            <div className="shrink-0 border-b border-line p-2">
              <SearchInput
                value={documentFilter}
                onValueChange={onDocumentFilterChange}
                placeholder="Filter by source name or URL…"
                aria-label="Filter dataset documents"
              />
            </div>

            {documents.length === 0 ? (
              <EmptyState
                size="inline"
                title="No documents match"
                description="The filter searches the whole corpus, not just this page — try a shorter term."
              />
            ) : (
              <ul className="min-h-0 flex-1 overflow-y-auto p-1.5">
                {documents.map((document) => {
                  const selected = document.id === selectedDocumentId;
                  const judged = judgedDocumentIds.has(document.id);
                  return (
                    <li key={document.id} className="mb-1 last:mb-0">
                      <button
                        type="button"
                        aria-current={selected || undefined}
                        onClick={() => onOpenDocument(document.id)}
                        className={cx(
                          "w-full cursor-pointer rounded-sm border px-2 py-1.5 text-left",
                          "transition-colors duration-150",
                          selected
                            ? "border-accent bg-surface-input ring-2 ring-accent/40"
                            : "border-transparent hover:border-line hover:bg-surface-input",
                        )}
                      >
                        <span className="flex items-center gap-1.5">
                          {judged && (
                            <span
                              title="Already has marked passages for this query"
                              className="h-1.5 w-1.5 shrink-0 rounded-full bg-secondary"
                            />
                          )}
                          <span
                            className={cx(
                              "min-w-0 truncate text-sm",
                              selected ? "text-ink" : "text-ink-dim",
                            )}
                            title={document.sourceUrl}
                          >
                            {document.sourceUrl}
                          </span>
                        </span>
                        <span className="type-meta mt-0.5 block text-ink-muted">
                          <span className="font-mono tabular-nums">
                            {document.length.toLocaleString()}
                          </span>{" "}
                          chars
                          {document.parserName ? ` · ${document.parserName}` : ""}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        ) : (
          <>
            <div className="flex shrink-0 flex-col gap-2 border-b border-line p-2">
              {pipelines.length === 0 ? (
                <p className="type-meta text-ink-muted">
                  No completed pipelines built from this dataset yet. Browse the
                  corpus by hand, or index it first.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1">
                    {pipelines.map((pipeline) => {
                      const on = selectedPipelineIds.includes(pipeline.id);
                      return (
                        <button
                          key={pipeline.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => togglePipeline(pipeline.id)}
                          className={cx(
                            "cursor-pointer rounded-sm border px-2 py-0.5 text-xs",
                            "transition-colors duration-150",
                            on
                              ? "border-accent bg-accent/15 text-accent"
                              : "border-line text-ink-dim hover:border-line-strong hover:text-ink",
                          )}
                        >
                          {pipeline.name}
                        </button>
                      );
                    })}
                  </div>
                  <Button
                    size="sm"
                    icon={<Sparkles size={12} />}
                    disabled={
                      busy ||
                      !hasSelectedCase ||
                      selectedPipelineIds.length === 0
                    }
                    onClick={() => onSuggest(selectedPipelineIds)}
                    className="self-start"
                  >
                    Suggest passages
                  </Button>
                  <p className="type-meta text-ink-muted">
                    An annotation aid only — what you accept is stored against
                    the dataset document, not against any pipeline or chunk.
                  </p>
                </>
              )}
            </div>

            {candidates.length === 0 ? (
              <EmptyState
                size="inline"
                title={
                  hasSelectedCase
                    ? "No suggestions yet"
                    : "Select a query first"
                }
                description={
                  hasSelectedCase
                    ? "Pick one or more pipelines above and ask them where the answer is."
                    : "Suggestions are retrieved for the open query."
                }
              />
            ) : (
              <ul className="min-h-0 flex-1 overflow-y-auto p-1.5">
                {candidates.map((candidate) => {
                  const key = spanKey(
                    candidate.documentId,
                    candidate.startOffset,
                    candidate.endOffset,
                  );
                  const markedGrade = gradeBySpan.get(key);
                  const pending = pendingKeys.has(key);
                  return (
                    <li
                      key={key}
                      aria-busy={pending || undefined}
                      className={cx(
                        "mb-1.5 rounded-sm border bg-surface-input p-2 last:mb-0",
                        "transition-colors duration-150",
                        // A marked suggestion carries the same left rule as the
                        // passage does in Marked passages, so the two columns
                        // read as one decision rather than two lists.
                        markedGrade
                          ? cx("border-line border-l-2", GRADE_RULE[markedGrade])
                          : "border-line",
                      )}
                    >
                      <p className="type-meta flex flex-wrap items-center gap-x-2 text-ink-muted">
                        <span className="font-mono tabular-nums text-ink-dim">
                          #{candidate.bestRank}
                        </span>
                        <span className="font-mono tabular-nums">
                          {candidate.startOffset}–{candidate.endOffset}
                        </span>
                        <span className="min-w-0 truncate">
                          {candidate.suggestedBy.join(", ")}
                        </span>
                      </p>
                      <p className="mt-1 line-clamp-4 text-xs text-ink-dim">
                        {candidate.text}
                      </p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1">
                        {GRADE_ORDER.map((grade) => {
                          const on = markedGrade === grade;
                          return (
                            <button
                              key={grade}
                              type="button"
                              aria-pressed={on}
                              disabled={pending}
                              onClick={() => void accept(candidate, grade)}
                              title={
                                on
                                  ? `Marked as ${GRADE_SHORT[grade].toLowerCase()} — remove it under Marked passages`
                                  : markedGrade
                                    ? `Re-grade this passage as ${GRADE_SHORT[grade].toLowerCase()}`
                                    : `Mark this passage as ${GRADE_SHORT[grade].toLowerCase()}`
                              }
                              className={cx(
                                "flex h-5 items-center gap-1 rounded-xs border px-1.5 text-2xs",
                                "transition-colors duration-150",
                                pending ? "cursor-progress" : "cursor-pointer",
                                on
                                  ? GRADE_CHIP_ON[grade]
                                  : cx(
                                      "border-line",
                                      // The grades not chosen step back once one
                                      // is, so the choice reads at a glance.
                                      markedGrade
                                        ? "text-ink-muted"
                                        : "text-ink-dim",
                                      !pending &&
                                        "hover:border-secondary/60 hover:bg-secondary/10 hover:text-ink",
                                    ),
                              )}
                            >
                              <span
                                aria-hidden
                                className={cx(
                                  "h-1.5 w-1.5 shrink-0 rounded-xs",
                                  GRADE_SWATCH[grade],
                                )}
                              />
                              {GRADE_SHORT[grade]}
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={() => onOpenDocument(candidate.documentId)}
                          className="type-meta ml-auto cursor-pointer text-accent transition-colors duration-150 hover:underline"
                        >
                          open document
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </PanelBody>
    </Panel>
  );
};

export default PassageFinder;
