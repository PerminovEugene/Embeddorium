import React, { createContext, useContext, useState } from "react";
import { Input, VariableGroup, Variable, Model } from "./types";
import { Match, DbMatch, SourceType, PipelineRun } from "./types";
import { Provider } from "./providers/types";
import { options, Similarity } from "./consts";
import {
  PipelineConfig,
  defaultPipeline,
  migrateLegacyForm,
} from "./search-config/pipeline";
import { validatePipeline } from "./search-config/validation";

export interface Errors {
  sourceVariableGroups: string[];
  sourceInputs: string[];
  candidateVariableGroups: string[];
  candidateInputs: string[];
}

export interface FormState {
  sourceVariableGroups: VariableGroup[];
  sourceInputs: Input[];

  candidateVariableGroups: VariableGroup[];
  candidateInputs: Input[];

  models: Model[];

  similarities: Similarity[];

  // DB-search mode: the staged retrieval pipeline (retrieval -> fusion ->
  // reranking -> output). Replaces the old flat searchMethod/topK/reranker
  // knobs so each candidate/result limit belongs to an explicit stage.
  pipeline: PipelineConfig;

  // DB-search mode: whether this launch should be persisted to the Search Lab
  // (search history / comparison page).
  saveResults: boolean;

  // Source mode: "manual" compares user inputs against user candidates;
  // "db" searches the collection of the selected pipeline run for each source
  // input (the run also supplies the embedding model used for the query).
  sourceType: SourceType;
  selectedRun: PipelineRun | null;

  // Compare mode: the saved provider supplying the embedding model. Its
  // type/model/port are resolved server-side from the id, replacing the old
  // manual Ollama-port + model-name inputs.
  selectedProvider: Provider | null;

  matches: Match[];
  dbMatches: DbMatch[];
}

interface FormContextType {
  state: FormState;

  // True while a compare/search request is in flight; the results area shows a
  // loader instead of the (stale) table.
  loading: boolean;
  setLoading: (loading: boolean) => void;

  // Variables
  updateVariable: (
    type: "source" | "candidate",
    groupId: string,
    variableId: string,
    input: string
  ) => void;
  addVariable: (type: "source" | "candidate", groupId: string) => void;
  removeVariable: (
    type: "source" | "candidate",
    groupId: string,
    variableId: string
  ) => void;
  addVariableGroup: (type: "source" | "candidate") => void;
  removeVariableGroup: (type: "source" | "candidate", groupId: string) => void;
  // Append a variable group pre-filled from a saved group's positional values.
  loadVariableGroup: (
    type: "source" | "candidate",
    saved: { id: string; values: string[] }
  ) => void;

  // Inputs
  updateInput: (
    type: "source" | "candidate",
    inputId: string,
    text: string
  ) => void;
  addInput: (type: "source" | "candidate") => void;
  removeInput: (type: "source" | "candidate", inputId: string) => void;
  // DB-search mode: bind a query row to an existing saved Search Query.
  selectSavedQuery: (
    type: "source" | "candidate",
    inputId: string,
    query: { id: string; text: string }
  ) => void;
  // DB-search mode: toggle "save this query" / set its label for a new query.
  setInputSaveQuery: (
    type: "source" | "candidate",
    inputId: string,
    saveQuery: boolean
  ) => void;
  setInputQueryLabel: (
    type: "source" | "candidate",
    inputId: string,
    queryLabel: string
  ) => void;

  addModel: () => void;
  removeModel: (id: string) => void;
  updateModel: (id: string, value: string) => void;

  checkSimilarity: (similarity: Similarity) => void;
  setSaveResults: (save: boolean) => void;
  // DB-search mode: apply a functional update to the staged pipeline config.
  updatePipeline: (fn: (prev: PipelineConfig) => PipelineConfig) => void;

  setSourceType: (sourceType: SourceType) => void;
  setSelectedRun: (run: PipelineRun | null) => void;
  setSelectedProvider: (provider: Provider | null) => void;

  // Reset
  resetForm: () => void;

  validate: () => string[];
  setMatches: (matches: Match[]) => void;
  setDbMatches: (matches: DbMatch[]) => void;
  saveFormToStorage: () => void;
}

const FormContext = createContext<FormContextType | null>(null);

export const useFormContext = () => {
  const ctx = useContext(FormContext);
  if (!ctx) throw new Error("useFormContext must be used inside FormProvider");
  return ctx;
};

const STORAGE_KEY = "formState";

/**
 * Resolve the staged pipeline config from persisted form state. Prefers a
 * newer UI's `pipeline` (overlaid stage-by-stage onto defaults so a partial or
 * older-shaped pipeline stays valid); falls back to migrating the pre-refactor
 * flat fields (searchMethod/topK/reranker) when no `pipeline` was stored.
 */
function hydratePipeline(
  persisted: Record<string, unknown>,
  fallback: PipelineConfig
): PipelineConfig {
  const stored = persisted.pipeline as Partial<PipelineConfig> | undefined;
  if (stored) {
    return {
      retrieval: { ...fallback.retrieval, ...stored.retrieval },
      fusion: { ...fallback.fusion, ...stored.fusion },
      reranking: { ...fallback.reranking, ...stored.reranking },
      output: { ...fallback.output, ...stored.output },
    };
  }
  return migrateLegacyForm({
    searchMethod: persisted.searchMethod as string | undefined,
    topK: persisted.topK as string | undefined,
    useReranking: persisted.useReranking as boolean | undefined,
    rerankerProviderId: persisted.rerankerProviderId as string | null | undefined,
    rerankerTopK: persisted.rerankerTopK as string | undefined,
  });
}

// UUID-based helpers
const createVariable = (): Variable => ({
  id: crypto.randomUUID(),
  input: "",
});

const createInput = (): Input => ({
  id: crypto.randomUUID(),
  text: "",
});

const createVariableGroup = (): VariableGroup => ({
  id: crypto.randomUUID(),
  variables: [createVariable()],
  savedGroupId: null,
});

const createModel = (): Model => ({
  id: crypto.randomUUID(),
  name: "",
});

export const FormProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const getDefaultState = (): FormState => ({
    sourceVariableGroups: [],
    sourceInputs: [createInput()],
    candidateVariableGroups: [],
    candidateInputs: [createInput()],
    models: [createModel()],
    similarities: [Similarity.COSINE],
    pipeline: defaultPipeline(),
    saveResults: true,
    sourceType: "manual",
    selectedRun: null,
    selectedProvider: null,
    matches: [],
    dbMatches: [],
  });

  const getInitialState = (): FormState => {
    const defaults = getDefaultState();
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      try {
        const parsed = JSON.parse(stored) as Partial<FormState>;
        // Merge over defaults so state persisted before newer fields existed
        // (e.g. dbMatches/sourceType) is still hydrated with valid values.
        const merged = {
          ...defaults,
          ...parsed,
          // Results belong only to the current page session. Explicitly clear
          // arrays written by older UI versions instead of restoring them.
          matches: [],
          dbMatches: [],
        };
        // Drop persisted similarity metrics that are no longer supported (e.g.
        // the removed normalized variants). Leaving them in would crash the
        // range selector (no metricConfig entry) and render empty table
        // columns. Fall back to the default when nothing valid remains.
        const validIds = new Set(options.map((o) => o.id));
        const similarities = merged.similarities.filter((s) =>
          validIds.has(s)
        );
        merged.similarities =
          similarities.length > 0 ? similarities : defaults.similarities;
        // Resolve the staged pipeline config. A state saved by a newer UI
        // already carries `pipeline` (overlaid on defaults so partial/older
        // pipeline shapes stay valid); a state saved by the pre-refactor UI
        // only has the flat searchMethod/topK/reranker fields, which are
        // migrated onto the pipeline so a returning user keeps their selection.
        merged.pipeline = hydratePipeline(
          parsed as Record<string, unknown>,
          defaults.pipeline,
        );
        return merged;
      } catch (e) {
        console.error("Failed to parse stored form state", e);
      }
    }
    return defaults;
  };
  const [state, setState] = useState<FormState>(getInitialState());
  const [loading, setLoading] = useState(false);

  // Preserve form inputs and preferences between visits, but never persist
  // result data from compare or database-search requests.
  const saveFormToStorage = () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...state, matches: [], dbMatches: [] })
    );
  };

  const getKey = (
    type: "source" | "candidate",
    kind: "VariableGroups" | "Inputs"
  ) =>
    `${type}${kind.charAt(0).toUpperCase()}${kind.slice(1)}` as keyof FormState;

  // Variable Groups
  const addVariableGroup = (type: "source" | "candidate") => {
    const key = getKey(type, "VariableGroups");
    setState((prev) => ({
      ...prev,
      [key]: [...(prev[key] as VariableGroup[]), createVariableGroup()],
    }));
  };

  const removeVariableGroup = (
    type: "source" | "candidate",
    groupId: string
  ) => {
    const key = getKey(type, "VariableGroups");
    setState((prev) => ({
      ...prev,
      [key]: (prev[key] as VariableGroup[]).filter(
        (group) => group.id !== groupId
      ),
    }));
  };

  const loadVariableGroup = (
    type: "source" | "candidate",
    saved: { id: string; values: string[] }
  ) => {
    const key = getKey(type, "VariableGroups");
    // A group must hold at least one variable; an empty saved group still
    // becomes a single blank slot the user can fill.
    const variables: Variable[] = (
      saved.values.length ? saved.values : [""]
    ).map((value) => ({ id: crypto.randomUUID(), input: value }));
    setState((prev) => ({
      ...prev,
      [key]: [
        ...(prev[key] as VariableGroup[]),
        // Remembering which library group this came from is what lets the
        // server attribute the resulting executions to it.
        { id: crypto.randomUUID(), variables, savedGroupId: saved.id },
      ],
    }));
  };

  const addVariable = (type: "source" | "candidate", groupId: string) => {
    const key = getKey(type, "VariableGroups");
    setState((prev) => ({
      ...prev,
      [key]: (prev[key] as VariableGroup[]).map((group) =>
        group.id === groupId
          ? {
              ...group,
              variables: [...group.variables, createVariable()],
              // Edited: no longer the saved group it was loaded from.
              savedGroupId: null,
            }
          : group
      ),
    }));
  };

  const removeVariable = (
    type: "source" | "candidate",
    groupId: string,
    variableId: string
  ) => {
    const key = getKey(type, "VariableGroups");
    setState((prev) => ({
      ...prev,
      [key]: (prev[key] as VariableGroup[])
        .map((group) =>
          group.id === groupId
            ? {
                ...group,
                variables: group.variables.filter((v) => v.id !== variableId),
                savedGroupId: null,
              }
            : group
        )
        .filter((g) => g.variables.length > 0),
    }));
  };

  const updateVariable = (
    type: "source" | "candidate",
    groupId: string,
    variableId: string,
    input: string
  ) => {
    const key = getKey(type, "VariableGroups");
    setState((prev) => ({
      ...prev,
      [key]: (prev[key] as VariableGroup[]).map((group) =>
        group.id === groupId
          ? {
              ...group,
              variables: group.variables.map((v) =>
                v.id === variableId ? { ...v, input } : v
              ),
              savedGroupId: null,
            }
          : group
      ),
    }));
  };

  const setSaveResults = (saveResults: boolean) => {
    setState((prev) => ({
      ...prev,
      saveResults,
    }));
  };

  const updatePipeline = (fn: (prev: PipelineConfig) => PipelineConfig) => {
    setState((prev) => ({
      ...prev,
      pipeline: fn(prev.pipeline),
    }));
  };

  // Inputs
  const addInput = (type: "source" | "candidate") => {
    const key = getKey(type, "Inputs");
    setState((prev) => ({
      ...prev,
      [key]: [...(prev[key] as Input[]), createInput()],
    }));
  };

  const removeInput = (type: "source" | "candidate", inputId: string) => {
    const key = getKey(type, "Inputs");
    setState((prev) => ({
      ...prev,
      [key]: (prev[key] as Input[]).filter((i) => i.id !== inputId),
    }));
  };

  const updateInput = (
    type: "source" | "candidate",
    inputId: string,
    text: string
  ) => {
    const key = getKey(type, "Inputs");
    setState((prev) => ({
      ...prev,
      // Editing the text unbinds any saved query: the row now describes a new
      // query, not the one that was selected.
      [key]: (prev[key] as Input[]).map((i) =>
        i.id === inputId ? { ...i, text, queryId: null } : i
      ),
    }));
  };

  const selectSavedQuery = (
    type: "source" | "candidate",
    inputId: string,
    query: { id: string; text: string }
  ) => {
    const key = getKey(type, "Inputs");
    setState((prev) => ({
      ...prev,
      [key]: (prev[key] as Input[]).map((i) =>
        i.id === inputId
          ? {
              ...i,
              text: query.text,
              queryId: query.id,
              saveQuery: false,
              queryLabel: null,
            }
          : i
      ),
    }));
  };

  const setInputSaveQuery = (
    type: "source" | "candidate",
    inputId: string,
    saveQuery: boolean
  ) => {
    const key = getKey(type, "Inputs");
    setState((prev) => ({
      ...prev,
      [key]: (prev[key] as Input[]).map((i) =>
        i.id === inputId ? { ...i, saveQuery } : i
      ),
    }));
  };

  const setInputQueryLabel = (
    type: "source" | "candidate",
    inputId: string,
    queryLabel: string
  ) => {
    const key = getKey(type, "Inputs");
    setState((prev) => ({
      ...prev,
      [key]: (prev[key] as Input[]).map((i) =>
        i.id === inputId ? { ...i, queryLabel } : i
      ),
    }));
  };

  // models

  const addModel = () => {
    setState((prev) => ({
      ...prev,
      models: [...prev.models, createModel()],
    }));
  };

  const removeModel = (id: string) => {
    setState((prev) => ({
      ...prev,
      models: prev.models.filter((m) => m.id !== id),
    }));
  };

  const updateModel = (id: string, input: string) => {
    setState((prev) => ({
      ...prev,
      models: prev.models.map((m) => (m.id === id ? { ...m, name: input } : m)),
    }));
  };

  const setMatches = (matches: Match[]) => {
    setState((prev) => ({
      ...prev,
      matches,
    }));
  };

  const setDbMatches = (dbMatches: DbMatch[]) => {
    setState((prev) => ({
      ...prev,
      dbMatches,
    }));
  };

  const setSourceType = (sourceType: SourceType) => {
    setState((prev) => ({
      ...prev,
      sourceType,
    }));
  };

  const setSelectedRun = (selectedRun: PipelineRun | null) => {
    setState((prev) => ({
      ...prev,
      selectedRun,
    }));
  };

  const setSelectedProvider = (selectedProvider: Provider | null) => {
    setState((prev) => ({
      ...prev,
      selectedProvider,
    }));
  };

  const checkSimilarity = (similarity: Similarity) => {
    setState((prev) => {
      console.log("context prev similarities", prev.similarities);
      const next = {
        ...prev,
        similarities: prev.similarities.includes(similarity)
          ? prev.similarities.filter((s) => s !== similarity)
          : [...prev.similarities, similarity],
      };
      console.log("context next similarities", next.similarities);
      return next;
    });
  };

  const validate = (): string[] => {
    const errors: string[] = [];
    const isDb = state.sourceType === "db";

    state.sourceInputs.forEach((input) => {
      if (input.text.trim() === "")
        errors.push("Source inputs should not be empty");
    });

    if (isDb) {
      // The embedding model comes from the selected run, and candidates /
      // similarity metrics are irrelevant: Qdrant ranks the nearest vectors
      // with the distance fixed at collection-creation time. The query is
      // embedded server-side via the pipeline's own Ollama endpoint, so no
      // port is collected here.
      if (!state.selectedRun)
        errors.push("Please select a pipeline run to search");
      // All stage/cross-stage checks (positive candidate limits, fusion pool
      // vs retriever sum, final results vs the final stage's input, reranker
      // provider selection) live in the pure pipeline validator so the form and
      // the run button share one source of truth.
      errors.push(...validatePipeline(state.pipeline).errors);
    } else {
      // The provider supplies the embedding model (and its port), replacing the
      // old manual model-name + Ollama-port inputs.
      if (!state.selectedProvider)
        errors.push("Please select a provider");
      state.candidateInputs.forEach((input) => {
        if (input.text.trim() === "")
          errors.push("Candidate inputs should not be empty");
      });
      if (state.similarities.length === 0)
        errors.push("Please select at least one similarity metric");
    }

    return errors;
  };

  // Reset all
  const resetForm = () => {
    localStorage.removeItem(STORAGE_KEY);
    setState(getDefaultState());
  };

  return (
    <FormContext.Provider
      value={{
        state,
        loading,
        setLoading,
        updateVariable,
        addVariable,
        removeVariable,
        addVariableGroup,
        removeVariableGroup,
        loadVariableGroup,
        updateInput,
        addInput,
        removeInput,
        selectSavedQuery,
        setInputSaveQuery,
        setInputQueryLabel,
        resetForm,

        addModel,
        removeModel,
        updateModel,

        checkSimilarity,
        setSaveResults,
        updatePipeline,

        setSourceType,
        setSelectedRun,
        setSelectedProvider,

        validate,
        setMatches,
        setDbMatches,
        saveFormToStorage,
      }}
    >
      {children}
    </FormContext.Provider>
  );
};
