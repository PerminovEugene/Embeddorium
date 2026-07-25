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
import { useFormContext } from "./FormContext";
import { LoadingState, Panel, PanelBody, PanelHeader } from "./ui";

/**
 * The Search workspace.
 *
 * Two modes share this layout: `manual` compares user-supplied inputs against
 * user-supplied candidates, while `db` queries an indexed collection through a
 * selected pipeline run. Which panels appear depends on that mode.
 */
const CompareComponent = () => {
  const { state, loading } = useFormContext();
  const isDb = state.sourceType === "db";
  const hasResults = isDb
    ? state.dbMatches.length > 0
    : state.matches.length > 0;

  return (
    <div className="flex flex-col gap-3">
      <Panel>
        <PanelHeader
          title={isDb ? "Source" : "Sources"}
          description={
            isDb
              ? "Whether to query an indexed collection or compare hand-written inputs."
              : "The provider supplying the embedding model, plus the inputs to compare."
          }
        />
        <PanelBody>
          {/* Source mode first. In manual mode the provider supplies the
              embedding model and sits on its own line below; in DB mode the
              pipeline run supplies it and lives in the Search parameters panel. */}
          <div className="mb-3 flex flex-col gap-3">
            <SourceModeSelector />
            {!isDb && <ProviderSelector />}
          </div>

          {/* In manual mode the source variables + inputs live in this same
              panel; in DB mode they move to their own "Queries" panel below so
              the layout mirrors the manual Sources/Candidates split. */}
          {!isDb && (
            <div className="flex flex-col gap-3 border-t border-line pt-3">
              <VariablesSection type="source" />
              <div className="border-t border-line pt-3">
                <InputsSection type="source" />
              </div>
            </div>
          )}
        </PanelBody>
      </Panel>

      {isDb && (
        <Panel>
          <PanelHeader
            title="Pipeline run configuration"
            description="Configure how candidates are retrieved, combined, reranked, and returned."
          />
          <PanelBody>
            <div className="flex flex-col gap-4">
              <RunSelector />
              <PipelineContextSummary />
              <SearchPipelineForm />
            </div>
          </PanelBody>
        </Panel>
      )}

      {isDb && (
        <Panel>
          <PanelHeader title="Queries" />
          <PanelBody>
            <VariablesSection type="source" />
            <div className="mt-3 border-t border-line pt-3">
              <InputsSection type="source" savedQueries />
            </div>
          </PanelBody>
        </Panel>
      )}

      {!isDb && (
        <Panel>
          <PanelHeader title="Candidates" />
          <PanelBody>
            <VariablesSection type="candidate" />
            <div className="mt-3 border-t border-line pt-3">
              <InputsSection type="candidate" />
            </div>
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
