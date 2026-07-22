import VariablesSection from "./VariablesSection";
import InputsSection from "./InputsSection";
import ResultTable from "./ResultTable";
import SimilaritySelector from "./SimilaritySelector";
import ProviderSelector from "./ProviderSelector";
import SubmitButton from "./Submit";
import SourceModeSelector from "./SourceModeSelector";
import RunSelector from "./RunSelector";
import SearchParamsSection from "./SearchParamsSection";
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

  return (
    <div className="flex flex-col gap-3">
      <Panel>
        <PanelHeader
          title={isDb ? "Source" : "Sources"}
          description={
            isDb
              ? "The indexed collection to query, and the run that supplies its embedding model."
              : "The provider supplying the embedding model, plus the inputs to compare."
          }
        />
        <PanelBody>
          {/* Source mode first, then the source of the embedding model: in
              manual mode the provider supplies it; in DB mode the selected
              pipeline run does. */}
          <div className="mb-3 flex flex-row flex-wrap gap-3">
            <SourceModeSelector />
            {isDb ? <RunSelector /> : <ProviderSelector />}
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
            title="Search parameters"
            description="Retrieval method, result count and optional reranking."
          />
          <PanelBody>
            <SearchParamsSection />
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
    </div>
  );
};

export default CompareComponent;
