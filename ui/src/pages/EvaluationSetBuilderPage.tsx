import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { RelevanceGrade } from "../api/evaluation";
import { useEvaluationBuilder } from "../hooks/useEvaluationBuilder";
import Card from "../components/common/Card";
import PageHeader from "../components/common/PageHeader";
import CorpusStateBadge from "../components/evaluation/CorpusStateBadge";
import CanonicalTextViewer from "../components/evaluation/CanonicalTextViewer";
import QueryPane from "../components/evaluation/QueryPane";
import DocumentPane from "../components/evaluation/DocumentPane";
import CandidatePane from "../components/evaluation/CandidatePane";
import JudgmentList from "../components/evaluation/JudgmentList";

// The Evaluation Set Builder: a stacked annotation workspace.
//
//   search queries
//   dataset documents
//   canonical parsed document + text selection
//
// The user picks a query once, then browses the corpus marking passages. The
// Dataset is fixed by the set, so it is never asked for again.
const EvaluationSetBuilderPage = () => {
  const { setId = "" } = useParams();
  const builder = useEvaluationBuilder(setId);

  // Which pipelines to ask for candidate suggestions — a local UI concern, not
  // part of the set (ground truth must not depend on the suggesting pipeline).
  const [candidatePipelineIds, setCandidatePipelineIds] = useState<string[]>([]);

  const {
    evaluationSet,
    staleness,
    cases,
    selectedCase,
    selectedCaseId,
    setSelectedCaseId,
    documents,
    documentTotal,
    documentFilter,
    setDocumentFilter,
    selectedDocumentId,
    documentWindow,
    openDocument,
    visibleJudgments,
    judgedDocumentIds,
    pipelines,
    candidates,
    busy,
    error,
    notice,
  } = builder;

  if (!evaluationSet) {
    return (
      <section>
        <PageHeader title="Evaluation set" />
        {error ? (
          <p className="rounded-lg border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
            {error}
          </p>
        ) : (
          <p className="text-sm text-emd-panel/60">Loading…</p>
        )}
      </section>
    );
  }

  return (
    <section>
      <PageHeader
        eyebrow="Evaluation set builder"
        title={evaluationSet.name}
        description={`Dataset: ${evaluationSet.datasetName} · preparation generation ${evaluationSet.corpusGeneration} · ${documentTotal} parsed documents`}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <CorpusStateBadge state={evaluationSet.corpusState} />
            <Link
              to={`/evaluation/${setId}/runs`}
              className="rounded-xl bg-emd-primary px-4 py-2.5 text-sm font-semibold text-emd-button-text shadow-md transition-all hover:shadow-lg"
            >
              Run evaluation
            </Link>
          </div>
        }
      />

      {/* Stale ground truth must be impossible to miss and impossible to run. */}
      {staleness && !staleness.isRunnable && (
        <div className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3">
          <p className="font-semibold text-amber-200">
            {staleness.staleJudgments.length} of {staleness.totalJudgments}{" "}
            judgments no longer match the dataset text
          </p>
          <p className="mt-1 text-sm text-amber-200/80">
            The Dataset was prepared again and the canonical text changed, so
            these passages may now point at different content. Evaluation runs
            are blocked until they are reviewed. Delete and re-mark the affected
            passages, then re-pin the corpus.
          </p>
          <ul className="mt-2 space-y-1 text-xs text-amber-200/70">
            {staleness.staleJudgments.slice(0, 5).map((stale) => (
              <li key={stale.judgmentId}>• {stale.reason}</li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => void builder.repin()}
            disabled={busy}
            className="mt-3 cursor-pointer rounded-lg border border-amber-400/40 px-3 py-1.5 text-xs text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
          >
            I have reviewed these — re-pin to the current corpus
          </button>
        </div>
      )}

      {error && (
        <p className="mb-4 rounded-lg border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      )}
      {notice && (
        <p className="mb-4 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          {notice}
        </p>
      )}

      <div className="flex flex-col gap-4">
        <QueryPane
          cases={cases}
          selectedCaseId={selectedCaseId}
          onSelect={setSelectedCaseId}
          onAdd={builder.addQuery}
          onDelete={builder.removeCase}
          onToggleNoAnswer={builder.toggleNoAnswer}
          busy={busy}
        />

        <DocumentPane
          documents={documents}
          total={documentTotal}
          filter={documentFilter}
          onFilterChange={setDocumentFilter}
          selectedDocumentId={selectedDocumentId}
          onSelect={openDocument}
          judgedDocumentIds={judgedDocumentIds}
        />

        <Card
          title={
            selectedCase
              ? `Marking passages for: "${selectedCase.queryText}"`
              : "Select a query to start annotating"
          }
        >
          {!selectedCase ? (
            <p className="text-sm text-emd-placeholder">
              Add or select a search query in the section above first.
            </p>
          ) : !selectedDocumentId ? (
            <p className="text-sm text-emd-placeholder">
              Choose a parsed document to read and select text in.
            </p>
          ) : !documentWindow ? (
            <p className="text-sm text-emd-placeholder">Loading document…</p>
          ) : (
            <>
              {documentWindow.truncated && (
                <p className="mb-3 rounded-lg border border-emd-border/25 bg-emd-background/5 px-3 py-2 text-xs text-emd-text/70">
                  Showing the first{" "}
                  {documentWindow.content.length.toLocaleString()} of{" "}
                  {documentWindow.length.toLocaleString()} characters. The
                  offsets shown are absolute canonical positions.
                </p>
              )}
              <p className="mb-3 text-xs text-emd-placeholder">
                Select any text below, then choose a relevance grade. Offsets
                are computed for you from the canonical parsed text.
              </p>
              <CanonicalTextViewer
                content={documentWindow.content}
                windowStart={documentWindow.start}
                judgments={visibleJudgments}
                onMarkPassage={builder.markPassage}
                disabled={busy}
              />
            </>
          )}
        </Card>

        {selectedCase && (
          <JudgmentList
            judgments={selectedCase.judgments}
            onChangeGrade={(judgment, grade: RelevanceGrade) =>
              void builder.changeJudgment(judgment, { grade })
            }
            onChangeNote={(judgment, note) =>
              void builder.changeJudgment(judgment, { note })
            }
            onRemove={(judgment) => void builder.removeJudgment(judgment)}
            busy={busy}
          />
        )}

        {selectedCase && (
          <CandidatePane
            pipelines={pipelines}
            selectedPipelineIds={candidatePipelineIds}
            onTogglePipeline={(id) =>
              setCandidatePipelineIds((prev) =>
                prev.includes(id)
                  ? prev.filter((p) => p !== id)
                  : [...prev, id],
              )
            }
            candidates={candidates}
            onSuggest={() => void builder.suggestCandidates(candidatePipelineIds)}
            onAccept={builder.acceptCandidate}
            onOpenDocument={openDocument}
            busy={busy}
          />
        )}
      </div>
    </section>
  );
};

export default EvaluationSetBuilderPage;
