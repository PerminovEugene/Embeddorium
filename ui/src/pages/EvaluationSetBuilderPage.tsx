import { Link, useParams } from "react-router-dom";
import { Play } from "lucide-react";
import { useEvaluationBuilder } from "../hooks/useEvaluationBuilder";
import {
  Button,
  ErrorBanner,
  ErrorState,
  LoadingState,
  Page,
  WarningBanner,
  WorkspaceStack,
  cx,
} from "../components/ui";
import CorpusStateBadge from "../components/evaluation/CorpusStateBadge";
import QueryPane from "../components/evaluation/QueryPane";
import PassageFinder from "../components/evaluation/PassageFinder";
import AnnotationPane from "../components/evaluation/AnnotationPane";

/**
 * The Evaluation Set Builder: a three-column annotation workspace.
 *
 *   queries  |  find passages  |  read & mark
 *
 * One column per question the annotator is answering — which information need,
 * where to look for it, and what in the text actually answers it. They were
 * previously five cards stacked down one scrolling page, which meant the query
 * being annotated and the text being annotated could not be on screen at the
 * same time; the work is a loop between those three things, so all three stay
 * visible and each column scrolls on its own.
 *
 * The Dataset is fixed by the set, so it is never asked for again here.
 */
const EvaluationSetBuilderPage = () => {
  const { setId = "" } = useParams();
  const builder = useEvaluationBuilder(setId);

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

  const backToRegistry = (
    <Link
      to="/evaluation"
      className="text-xs text-ink-muted transition-colors duration-150 hover:text-accent"
    >
      ← Evaluation
    </Link>
  );

  if (!evaluationSet) {
    return (
      <Page title="Evaluation set" breadcrumb={backToRegistry}>
        {error ? <ErrorState message={error} /> : <LoadingState />}
      </Page>
    );
  }

  return (
    <Page
      title={evaluationSet.name}
      description={`${evaluationSet.datasetName} · preparation generation ${evaluationSet.corpusGeneration} · ${documentTotal} parsed documents`}
      breadcrumb={backToRegistry}
      badge={<CorpusStateBadge state={evaluationSet.corpusState} />}
      actions={
        <Link to={`/evaluation/${setId}/runs`}>
          <Button variant="primary" icon={<Play size={12} />}>
            Run evaluation
          </Button>
        </Link>
      }
      layout="workspace"
    >
      <WorkspaceStack>
        {/* Stale ground truth must be impossible to miss and impossible to
            run: scoring against text nobody annotated produces confident,
            wrong numbers, and nothing about the output would look suspicious. */}
        {staleness && !staleness.isRunnable && (
          <WarningBanner
            title={`${staleness.staleJudgments.length} of ${staleness.totalJudgments} marked passages no longer match the dataset text`}
            message="The dataset was prepared again and its canonical text changed, so these spans may now point at different content. Delete and re-mark the affected passages, then re-pin the corpus."
            action={
              <Button size="sm" loading={busy} onClick={() => void builder.repin()}>
                I have reviewed these — re-pin
              </Button>
            }
            details={staleness.staleJudgments
              .slice(0, 5)
              .map((stale) => stale.reason)}
          />
        )}

        {error && <ErrorBanner message={error} />}
        {notice && (
          <p className="type-meta rounded-sm border border-ok/30 bg-ok/10 px-2.5 py-1.5 text-ok">
            {notice}
          </p>
        )}

        {/* Three panes on a wide screen. Below `xl` the finder joins the
            reader's column, and below `lg` everything stacks — at which point
            the two list panes are capped so the reader keeps usable height. */}
        <div
          className={cx(
            "grid min-h-0 flex-1 grid-cols-1 gap-3",
            "lg:grid-cols-[17rem_minmax(0,1fr)]",
            "xl:grid-cols-[18rem_19rem_minmax(0,1fr)]",
          )}
        >
          <div className="grid min-h-0 max-lg:max-h-[var(--scroll-md)]">
            <QueryPane
              cases={cases}
              selectedCaseId={selectedCaseId}
              onSelect={setSelectedCaseId}
              onAdd={builder.addQuery}
              onDelete={builder.removeCase}
              onToggleNoAnswer={builder.toggleNoAnswer}
              busy={busy}
            />
          </div>

          <div className="grid min-h-0 min-w-0 max-xl:max-h-[var(--scroll-md)] xl:max-h-none">
            <PassageFinder
              documents={documents}
              documentTotal={documentTotal}
              documentFilter={documentFilter}
              onDocumentFilterChange={setDocumentFilter}
              selectedDocumentId={selectedDocumentId}
              onOpenDocument={openDocument}
              judgedDocumentIds={judgedDocumentIds}
              pipelines={pipelines}
              candidates={candidates}
              onSuggest={(ids) => void builder.suggestCandidates(ids)}
              onAccept={builder.acceptCandidate}
              judgments={selectedCase?.judgments ?? []}
              hasSelectedCase={selectedCase !== null}
              busy={busy}
            />
          </div>

          <div className="grid min-h-0 min-w-0">
            <AnnotationPane
              selectedCase={selectedCase}
              selectedDocumentId={selectedDocumentId}
              documentWindow={documentWindow}
              visibleJudgments={visibleJudgments}
              onMarkPassage={builder.markPassage}
              onChangeGrade={(judgment, grade) =>
                void builder.changeJudgment(judgment, { grade })
              }
              onChangeNote={(judgment, note) =>
                void builder.changeJudgment(judgment, { note })
              }
              onRemoveJudgment={(judgment) =>
                void builder.removeJudgment(judgment)
              }
              onOpenDocument={openDocument}
              busy={busy}
            />
          </div>
        </div>
      </WorkspaceStack>
    </Page>
  );
};

export default EvaluationSetBuilderPage;
