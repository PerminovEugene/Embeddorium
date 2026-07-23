import { useState } from "react";
import { substituteVariables } from "../utils/helpers";
import { useFormContext } from "./FormContext";
import { Match, DbMatch } from "./types";
import { SERVER_URL } from "./consts";
import { toWireConfig } from "./search-config/pipeline";
import { validatePipeline } from "./search-config/validation";
import { Button, Panel, PanelBody, PanelHeader, Toggle } from "./ui";

export const inputIdGroupSeparator = "____";

// Read the server's error message from a failed response. The API returns
// `{ "detail": "..." }` (FastAPI's HTTPException shape); fall back to the status
// code when there's no JSON body.
async function readErrorDetail(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (body && typeof body.detail === "string") return body.detail;
  } catch {
    // no JSON body to read
  }
  return `Request failed (${res.status})`;
}

const SubmitButton = () => {
  const [errors, setErrors] = useState<string[]>([]);
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    state,
    loading,
    setLoading,
    validate,
    setMatches,
    setDbMatches,
    setSaveResults,
    saveFormToStorage,
  } = useFormContext();

  const isDb = state.sourceType === "db";
  // In DB-search mode, disable the run action when the pipeline config is
  // invalid or no run is selected, so an unrunnable configuration can never be
  // submitted (cross-stage errors surface inline in the form).
  const pipelineInvalid =
    isDb && (!state.selectedRun || !validatePipeline(state.pipeline).canRun);

  const validateForm = (): boolean => {
    const errors = validate();
    setErrors(errors);
    return errors.length === 0;
  };

  const buildProcessedSourceInputs = () =>
    state.sourceInputs
      .map((input) =>
        state.sourceVariableGroups.length
          ? // With variable groups the row expands into one execution per group,
            // each with different substituted text — so saved-query identity
            // (which is about a single query text) is not carried here.
            state.sourceVariableGroups.map((group) => ({
              id: input.id + inputIdGroupSeparator + group.id,
              text: substituteVariables(input.text, group.variables),
            }))
          : {
              id: input.id,
              text: input.text,
              // Bind the execution to an existing saved query, or ask the
              // server to save this new query — DB-search mode only.
              ...(input.queryId ? { queryId: input.queryId } : {}),
              ...(input.saveQuery
                ? { saveQuery: true, queryLabel: input.queryLabel ?? null }
                : {}),
            },
      )
      .flat();

  const handleSearch = async () => {
    if (!validateForm()) return;
    setServerError(null);

    const processedSourceInputs = buildProcessedSourceInputs();

    const data = {
      configuration: {
        // The run supplies the collection + embedding model server-side.
        runId: state.selectedRun?.id,
        // Whether to persist this run to the Search Lab (history + comparison).
        saveResults: state.saveResults,
        // The staged pipeline (retrieval -> fusion -> reranking -> output).
        // Inactive stages are omitted, so the backend sees exactly the
        // effective configuration.
        ...toWireConfig(state.pipeline),
      },
      source: { inputs: processedSourceInputs },
    };

    setLoading(true);
    try {
      const res = await fetch(`${SERVER_URL}/search`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));

      const result = await res.json();
      saveFormToStorage();
      const dbMatches: DbMatch[] = (result.results ?? []).map(
        (hit: DbMatch) => {
          const queryText = processedSourceInputs.find(
            (input) => input.id === hit.source_id,
          )?.text;
          return { ...hit, queryText: queryText ?? hit.queryText };
        },
      );
      setDbMatches(dbMatches);
    } catch (error) {
      console.error("Error searching collection:", error);
      setDbMatches([]);
      setServerError(error instanceof Error ? error.message : "Search failed");
    } finally {
      setLoading(false);
    }
  };

  const handleCompare = async () => {
    if (state.sourceType === "db") {
      handleSearch();
      return;
    }

    if (!validateForm()) return;
    setServerError(null);

    const processedSourceInputs = buildProcessedSourceInputs();

    const processedCandidateInputs = state.candidateInputs
      .map((input) =>
        state.candidateVariableGroups.length
          ? state.candidateVariableGroups.map((group) => ({
              id: input.id + inputIdGroupSeparator + group.id,
              text: substituteVariables(input.text, group.variables),
            }))
          : { id: input.id, text: input.text },
      )
      .flat();

    const data = {
      configuration: {
        // The provider supplies the embedding type/model/port server-side.
        providerId: state.selectedProvider?.id,
        similarities: state.similarities,
      },
      source: { inputs: processedSourceInputs },
      candidates: { inputs: processedCandidateInputs },
    };

    setLoading(true);
    try {
      const res = await fetch(`${SERVER_URL}/compare`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error(await readErrorDetail(res));

      const result = await res.json();
      saveFormToStorage();
      const enrichedMatches = result.matches.map((match: Match) => {
        const sourceText = processedSourceInputs.find(
          (input) => input.id === match.source_id,
        )?.text;
        const candidateText = processedCandidateInputs.find(
          (input) => input.id === match.candidate_id,
        )?.text;
        return { ...match, sourceText, candidateText };
      });
      setMatches(enrichedMatches);
    } catch (error) {
      console.error("Error sending data to server:", error);
      setMatches([]);
      setServerError(
        error instanceof Error ? error.message : "Comparison failed",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {(errors.length > 0 || serverError) && (
        <section className="rounded-md border border-danger/40 bg-danger/10 p-2.5 text-[12px] text-danger">
          {errors.map((error, index) => (
            <div key={error + index}>{error}</div>
          ))}
          {serverError && <div>{serverError}</div>}
        </section>
      )}

      {/* "Save run to Search Lab" lives with the run action, not in the
          retrieval grid, so persistence reads as a property of the launch. */}
      {isDb && (
        //   <section className="rounded-md border border-success/40 bg-success/10 p-2.5 text-[12px] text-success">
        //     <div className="max-w-2xl">
        //       <Toggle
        //         checked={state.saveResults}
        //         onCheckedChange={setSaveResults}
        //         label="Save run to Search Lab"
        //         description="Saves the query, effective configuration, per-retriever rankings, fused ranking, reranked ranking, final results, and stage latency/metadata — so this run can be compared stage-by-stage in the Search Lab."
        //       />
        //     </div>
        //   </section>
        // )}
        <Panel>
          <PanelHeader title="Result storage configuration" />
          <PanelBody>
            <Toggle
              checked={state.saveResults}
              onCheckedChange={setSaveResults}
              label="Save run to Search Lab"
              description="Saves the query, effective configuration, per-retriever rankings, fused ranking, reranked ranking, final results, and stage latency/metadata — so this run can be compared stage-by-stage in the Search Lab."
            />
          </PanelBody>
        </Panel>
      )}

      <div className="flex items-center space-between gap-3">
        <Button
          variant="primary"
          size="lg"
          onClick={handleCompare}
          loading={loading}
          disabled={pipelineInvalid}
          title={
            pipelineInvalid
              ? "Fix the pipeline configuration above to run the search"
              : undefined
          }
        >
          {loading ? "Searching…" : "Search"}
        </Button>
        {pipelineInvalid && (
          <span className="text-[11px] text-ink-muted">
            Fix the configuration above to run the search.
          </span>
        )}
      </div>
    </div>
  );
};

export default SubmitButton;
