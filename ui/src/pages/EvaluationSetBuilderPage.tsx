import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { RelevanceGrade } from "../api/evaluation";
import { useEvaluationBuilder } from "../hooks/useEvaluationBuilder";
import Card from "../components/common/Card";
import {
  Button,
  ErrorBanner,
  ErrorState,
  LoadingState,
  Page,
} from "../components/ui";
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
      <Page
        title="Evaluation set"
        breadcrumb={
          <Link
            to="/evaluation"
            className="text-[11px] text-ink-muted transition-colors duration-150 hover:text-accent"
          >
            ← Evaluation
          </Link>
        }
      >
        {error ? <ErrorState message={error} /> : <LoadingState />}
      </Page>
    );
  }

  return (
    <Page
      title={evaluationSet.name}
      description={`${evaluationSet.datasetName} · preparation generation ${evaluationSet.corpusGeneration} · ${documentTotal} parsed documents`}
      breadcrumb={
        <Link
          to="/evaluation"
          className="text-[11px] text-ink-muted transition-colors duration-150 hover:text-accent"
        >
          ← Evaluation
        </Link>
      }
      badge={<CorpusStateBadge state={evaluationSet.corpusState} />}
      actions={
        <Link to={`/evaluation/${setId}/runs`}>
          <Button variant="primary">Run evaluation</Button>
        </Link>
      }
    >
      {/* Stale ground truth must be impossible to miss and impossible to run. */}
      {staleness && !staleness.isRunnable && (
        <div className="mb-3 rounded-sm border border-warn/40 bg-warn/10 px-3 py-2">
          <p className="text-[12px] font-semibold text-warn">
            {staleness.staleJudgments.length} of {staleness.totalJudgments}{" "}
            judgments no longer match the dataset text
          </p>
          <p className="mt-1 text-[11px] text-warn/80">
            The Dataset was prepared again and the canonical text changed, so
            these passages may now point at different content. Evaluation runs
            are blocked until they are reviewed. Delete and re-mark the affected
            passages, then re-pin the corpus.
          </p>
          <ul className="mt-2 space-y-0.5 text-[11px] text-warn/70">
            {staleness.staleJudgments.slice(0, 5).map((stale) => (
              <li key={stale.judgmentId}>• {stale.reason}</li>
            ))}
          </ul>
          <Button
            size="sm"
            onClick={() => void builder.repin()}
            loading={busy}
            className="mt-2 border-warn/40 text-warn hover:bg-warn/20"
          >
            I have reviewed these — re-pin to the current corpus
          </Button>
        </div>
      )}

      {error && (
        <div className="mb-3">
          <ErrorBanner message={error} />
        </div>
      )}
      {notice && (
        <p className="mb-3 rounded-sm border border-ok/30 bg-ok/10 px-2.5 py-2 text-[11px] text-ok">
          {notice}
        </p>
      )}

      <div className="flex flex-col gap-3">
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
            <p className="text-sm text-ink-muted">
              Add or select a search query in the section above first.
            </p>
          ) : !selectedDocumentId ? (
            <p className="text-sm text-ink-muted">
              Choose a parsed document to read and select text in.
            </p>
          ) : !documentWindow ? (
            <p className="text-sm text-ink-muted">Loading document…</p>
          ) : (
            <>
              {documentWindow.truncated && (
                <p className="mb-3 rounded-lg border border-line/25 bg-surface-app/5 px-3 py-2 text-xs text-ink/70">
                  Showing the first{" "}
                  {documentWindow.content.length.toLocaleString()} of{" "}
                  {documentWindow.length.toLocaleString()} characters. The
                  offsets shown are absolute canonical positions.
                </p>
              )}
              <p className="mb-3 text-xs text-ink-muted">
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
    </Page>
  );
};

export default EvaluationSetBuilderPage;
