import React, { createContext, useContext, useState } from "react";
import { Input, VariableGroup, Variable, Model } from "./types";
import { Match, DbMatch, SourceType, SearchMethod, PipelineRun } from "./types";
import { Provider } from "./providers/types";
import { options, Similarity } from "./consts";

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

  // DB-search mode: how many results (nearest chunks) to return per query.
  topK: string;

  // DB-search mode: how queries are matched (dense vectors vs lexical BM25).
  searchMethod: SearchMethod;

  // DB-search mode: whether this launch should be persisted to the search
  // history (and thus appear on the comparison page).
  saveResults: boolean;

  // DB-search mode, hybrid only: optional cross-encoder reranking of the fused
  // RRF pool. When enabled, the query needs a cross-encoder provider and a
  // rerankerTopK cut-off; the backend ignores these unless searchMethod is
  // "hybrid".
  useReranking: boolean;
  rerankerProviderId: string | null;
  rerankerTopK: string;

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
  loadVariableGroup: (type: "source" | "candidate", values: string[]) => void;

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
  changeTopK: (value: string) => void;
  setSearchMethod: (method: SearchMethod) => void;
  setSaveResults: (save: boolean) => void;
  setUseReranking: (use: boolean) => void;
  setRerankerProviderId: (id: string | null) => void;
  setRerankerTopK: (value: string) => void;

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
    topK: "10",
    searchMethod: "semantic",
    saveResults: true,
    useReranking: false,
    rerankerProviderId: null,
    rerankerTopK: "10",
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
        // Migrate the search method from the pre-rename vocabulary so a
        // returning user keeps their selection: "embedding" → "semantic",
        // "bm25" → "keyword". Fall back to the default for anything else no
        // longer supported.
        const searchMethodMigrations: Record<string, SearchMethod> = {
          embedding: "semantic",
          bm25: "keyword",
        };
        const persistedMethod = merged.searchMethod as string;
        if (persistedMethod in searchMethodMigrations) {
          merged.searchMethod = searchMethodMigrations[persistedMethod];
        } else if (
          !["semantic", "keyword", "hybrid"].includes(persistedMethod)
        ) {
          merged.searchMethod = defaults.searchMethod;
        }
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
    values: string[]
  ) => {
    const key = getKey(type, "VariableGroups");
    // A group must hold at least one variable; an empty saved group still
    // becomes a single blank slot the user can fill.
    const variables: Variable[] = (values.length ? values : [""]).map(
      (value) => ({ id: crypto.randomUUID(), input: value })
    );
    setState((prev) => ({
      ...prev,
      [key]: [
        ...(prev[key] as VariableGroup[]),
        { id: crypto.randomUUID(), variables },
      ],
    }));
  };

  const addVariable = (type: "source" | "candidate", groupId: string) => {
    const key = getKey(type, "VariableGroups");
    setState((prev) => ({
      ...prev,
      [key]: (prev[key] as VariableGroup[]).map((group) =>
        group.id === groupId
          ? { ...group, variables: [...group.variables, createVariable()] }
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
            }
          : group
      ),
    }));
  };

  const changeTopK = (topK: string) => {
    setState((prev) => ({
      ...prev,
      topK,
    }));
  };

  const setSearchMethod = (searchMethod: SearchMethod) => {
    setState((prev) => ({
      ...prev,
      searchMethod,
    }));
  };

  const setSaveResults = (saveResults: boolean) => {
    setState((prev) => ({
      ...prev,
      saveResults,
    }));
  };

  const setUseReranking = (useReranking: boolean) => {
    setState((prev) => ({
      ...prev,
      useReranking,
    }));
  };

  const setRerankerProviderId = (rerankerProviderId: string | null) => {
    setState((prev) => ({
      ...prev,
      rerankerProviderId,
    }));
  };

  const setRerankerTopK = (rerankerTopK: string) => {
    setState((prev) => ({
      ...prev,
      rerankerTopK,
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
      const topK = Number(state.topK);
      if (state.topK.trim() === "" || !Number.isInteger(topK) || topK < 1)
        errors.push("Top K should be a positive whole number");
      // Reranking is hybrid-only and opt-in; when enabled it needs a
      // cross-encoder provider and an explicit positive cut-off (the backend
      // has no default for rerankerTopK).
      if (state.searchMethod === "hybrid" && state.useReranking) {
        if (!state.rerankerProviderId)
          errors.push("Please select a reranker provider");
        const rerankerTopK = Number(state.rerankerTopK);
        if (
          state.rerankerTopK.trim() === "" ||
          !Number.isInteger(rerankerTopK) ||
          rerankerTopK < 1
        )
          errors.push("Reranker Top K should be a positive whole number");
      }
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
        changeTopK,
        setSearchMethod,
        setSaveResults,
        setUseReranking,
        setRerankerProviderId,
        setRerankerTopK,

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
