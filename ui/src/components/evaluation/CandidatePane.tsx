import React from "react";
import { Candidate, RelevanceGrade, GRADE_LABELS } from "../../api/evaluation";
import Card from "../common/Card";

interface PipelineOption {
  id: string;
  name: string;
}

interface Props {
  pipelines: PipelineOption[];
  selectedPipelineIds: string[];
  onTogglePipeline: (id: string) => void;
  candidates: Candidate[];
  onSuggest: () => void;
  onAccept: (candidate: Candidate, grade: RelevanceGrade) => void;
  onOpenDocument: (documentId: string) => void;
  busy: boolean;
}

// Optional candidate-assisted annotation.
//
// Existing pipelines suggest passages the user might otherwise have to hunt for
// by hand. This is purely an aid: what gets stored is a canonical Dataset span,
// identical to what manual browsing produces. The suggesting pipeline is never
// recorded on the Evaluation Set, so ground truth stays independent of it.
const CandidatePane: React.FC<Props> = ({
  pipelines,
  selectedPipelineIds,
  onTogglePipeline,
  candidates,
  onSuggest,
  onAccept,
  onOpenDocument,
  busy,
}) => (
  <Card title="Suggest passages from existing pipelines (optional)">
    {pipelines.length === 0 ? (
      <p className="text-sm text-emd-placeholder">
        No completed pipelines built from this Dataset yet. Browse the corpus
        manually, or build a pipeline first.
      </p>
    ) : (
      <>
        <p className="mb-3 text-xs text-emd-placeholder">
          Only pipelines built from this set's Dataset are listed. Suggestions
          are an annotation aid — the passages you accept are stored against the
          Dataset document, not against any pipeline or chunk.
        </p>

        <div className="mb-3 flex flex-wrap gap-2">
          {pipelines.map((pipeline) => {
            const selected = selectedPipelineIds.includes(pipeline.id);
            return (
              <button
                key={pipeline.id}
                type="button"
                onClick={() => onTogglePipeline(pipeline.id)}
                className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs transition-colors ${
                  selected
                    ? "border-emd-primary bg-emd-primary/20 text-emd-text"
                    : "border-emd-border/25 text-emd-text/70 hover:text-emd-primary"
                }`}
              >
                {pipeline.name}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onSuggest}
          disabled={busy || selectedPipelineIds.length === 0}
          className="cursor-pointer rounded-lg bg-emd-accent px-3 py-2 text-sm font-semibold text-emd-button-text transition-colors hover:bg-emd-primary disabled:opacity-50"
        >
          Suggest candidate passages
        </button>

        {candidates.length > 0 && (
          <ul className="mt-4 space-y-3">
            {candidates.map((candidate) => (
              <li
                key={`${candidate.documentId}:${candidate.startOffset}`}
                className="rounded-lg border border-emd-border/25 bg-emd-background/5 p-3"
              >
                <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-emd-placeholder">
                  <span>rank {candidate.bestRank}</span>
                  <span>· chars {candidate.startOffset}–{candidate.endOffset}</span>
                  <span>· suggested by {candidate.suggestedBy.join(", ")}</span>
                  <button
                    type="button"
                    onClick={() => onOpenDocument(candidate.documentId)}
                    className="cursor-pointer text-emd-primary underline-offset-2 hover:underline"
                  >
                    open document
                  </button>
                </div>
                <p className="mb-2 text-sm text-emd-text/80">
                  {candidate.text.length > 400
                    ? `${candidate.text.slice(0, 400)}…`
                    : candidate.text}
                </p>
                <div className="flex flex-wrap gap-2">
                  {([3, 2, 1] as RelevanceGrade[]).map((grade) => (
                    <button
                      key={grade}
                      type="button"
                      disabled={busy}
                      onClick={() => onAccept(candidate, grade)}
                      className="cursor-pointer rounded border border-emd-border/25 px-2 py-1 text-xs text-emd-text/80 hover:border-emd-primary hover:text-emd-primary disabled:opacity-50"
                    >
                      Mark {GRADE_LABELS[grade].toLowerCase()}
                    </button>
                  ))}
                  <span className="self-center text-xs text-emd-placeholder/80">
                    or open the document to select a more precise range
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </>
    )}
  </Card>
);

export default CandidatePane;
