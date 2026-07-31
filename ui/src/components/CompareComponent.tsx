import VariablesSection from "./VariablesSection";
import InputsSection from "./InputsSection";
import ResultTable from "./ResultTable";
import SimilaritySelector from "./SimilaritySelector";
import ProviderSelector from "./ProviderSelector";
import SubmitButton from "./Submit";
import SourceModeSelector from "./SourceModeSelector";
import RunSelector from "./RunSelector";
import PipelineContextSummary from "./search-config/PipelineContextSummary";
import SearchPipelineForm from "./search-config/SearchPipelineForm";
import { PipelineFormProvider } from "./search-config/PipelineFormContext";
import { useFormContext } from "./FormContext";
import { LoadingState, Panel, PanelBody, PanelHeader, Section } from "./ui";

/**
 * The optional variable-groups section.
 *
 * Collapsed by default until groups exist, so the feature stays discoverable
 * without occupying the top of the form for the majority of searches that never
 * use it. Opens automatically when groups already exist, since hiding populated
 * state would misrepresent what will run.
 */
const VariableGroupsSection: React.FC<{ type: "source" | "candidate" }> = ({
  type,
}) => {
  const { state } = useFormContext();
  const hasGroups = state[`${type}VariableGroups`].length > 0;

  return (
    <Section
      title="Variable groups"
      description="Each group fills the {{0}}, {{1}} … placeholders once, running every query per group."
      collapsible
      defaultOpen={hasGroups}
    >
      <VariablesSection type={type} />
    </Section>
  );
};

/**
 * The queries to run — identical in both source modes.
 *
 * A query is the same object either way (a template, optionally bound to a
 * saved Search Query, optionally expanded by variable groups); only what it is
 * matched against differs. Rendering one component in both modes is what keeps
 * that true: manual mode used to inline a stripped-down input list inside the
 * provider panel, so the saved-query library was unreachable there and the two
 * modes disagreed about what a query is.
 */
const QueriesPanel: React.FC = () => (
  <Panel>
    <PanelHeader
      title="Queries"
      description="What to search for. Templates are expanded once per variable group."
    />
    <PanelBody padding="none">
      <div className="border-b border-line p-3">
        <InputsSection type="source" savedQueries />
      </div>
      <VariableGroupsSection type="source" />
    </PanelBody>
  </Panel>
);

/**
 * The Search workspace.
 *
 * Two modes share this layout: `manual` compares user-supplied inputs against
 * user-supplied candidates, while `db` queries an indexed collection through a
 * selected pipeline run. Which panels appear depends on that mode, but the
 * panel order does not: source configuration, then queries, then whatever the
 * queries run against.
 */
const CompareComponent = () => {
  const { state, loading, updatePipeline } = useFormContext();
  const isDb = state.sourceType === "db";
  const hasResults = isDb
    ? state.dbMatches.length > 0
    : state.matches.length > 0;

  return (
    <div className="flex flex-col gap-3">
      <Panel>
        <PanelHeader
          title="Select source type"
          description={
            isDb
              ? "Whether to query an indexed collection or compare hand-written inputs."
              : "Where the queries run, plus the provider supplying the embedding model."
          }
        />
        <PanelBody>
          <div className="flex flex-col gap-3">
            <SourceModeSelector />
            {!isDb && <ProviderSelector />}
            {!!isDb && <RunSelector />}
          </div>
        </PanelBody>
      </Panel>

      {isDb && (
        <Panel>
          <PanelHeader
            title="Seach configuration"
            description="Configure how candidates are retrieved, combined, reranked, and returned."
          />
          <PanelBody>
            <div className="flex flex-col gap-4">
              <PipelineContextSummary />
              {/* The staged config form is shared with the Evaluation runs
                  page, so it reads the pipeline through its own narrow context
                  rather than reaching into this page's form state. */}
              <PipelineFormProvider
                value={{ pipeline: state.pipeline, updatePipeline }}
              >
                <SearchPipelineForm />
              </PipelineFormProvider>
            </div>
          </PanelBody>
        </Panel>
      )}

      {/* Queries sit directly above what they are matched against — the
          collection in DB mode, the candidate list in manual mode. */}
      <QueriesPanel />

      {!isDb && (
        <Panel>
          <PanelHeader title="Candidates" />
          <PanelBody padding="none">
            <div className="border-b border-line p-3">
              <InputsSection type="candidate" />
            </div>
            <VariableGroupsSection type="candidate" />
          </PanelBody>
        </Panel>
      )}

      {!isDb && (
        <Panel>
          <PanelHeader
            title="Metrics"
            description="Similarity functions to score each pair with."
          />
          <PanelBody>
            <SimilaritySelector />
          </PanelBody>
        </Panel>
      )}

      <SubmitButton />

      {/* The results panel only appears once a search is running or has
          returned rows, so an empty "Matches" panel never trails the form
          with dead vertical space before the first search. */}
      {(loading || hasResults) && (
        <Panel>
          <PanelHeader title="Matches" />
          {loading ? (
            <LoadingState label="Running search…" />
          ) : (
            <PanelBody padding="none">
              <div className="overflow-x-auto">
                <ResultTable />
              </div>
            </PanelBody>
          )}
        </Panel>
      )}
    </div>
  );
};

export default CompareComponent;
