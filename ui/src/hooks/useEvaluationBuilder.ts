import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Candidate,
  CompatiblePipeline,
  EvaluationCase,
  EvaluationSet,
  Judgment,
  RelevanceGrade,
  StalenessReport,
  createCase,
  createJudgment,
  deleteCase,
  deleteJudgment,
  fetchCandidates,
  fetchCases,
  fetchCompatiblePipelines,
  fetchEvaluationSet,
  fetchStaleness,
  repinCorpus,
  updateCase,
  updateJudgment,
} from "../api/evaluation";
import {
  DatasetDocument,
  fetchDatasetDocuments,
  fetchDocumentContent,
} from "../api/datasetDocuments";
import {
  defaultPipeline,
  toWireConfig,
} from "../components/search-config/pipeline";

interface DocumentWindow {
  content: string;
  // Canonical offset of content[0] — non-zero when showing a window.
  start: number;
  length: number;
  truncated: boolean;
}

/**
 * All data and mutations for the Evaluation Set Builder workspace.
 *
 * The component that uses this stays purely presentational: every fetch, every
 * reload-after-mutation, and the loading/error handling live here.
 */
export function useEvaluationBuilder(setId: string) {
  const [evaluationSet, setEvaluationSet] = useState<EvaluationSet | null>(null);
  const [staleness, setStaleness] = useState<StalenessReport | null>(null);
  const [cases, setCases] = useState<EvaluationCase[]>([]);
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);

  const [documents, setDocuments] = useState<DatasetDocument[]>([]);
  const [documentTotal, setDocumentTotal] = useState(0);
  const [documentFilter, setDocumentFilter] = useState("");
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(
    null,
  );
  const [documentWindow, setDocumentWindow] = useState<DocumentWindow | null>(
    null,
  );

  const [pipelines, setPipelines] = useState<CompatiblePipeline[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const selectedCase = useMemo(
    () => cases.find((c) => c.id === selectedCaseId) ?? null,
    [cases, selectedCaseId],
  );

  // Highlights: judgments for the selected query in the open document.
  const visibleJudgments = useMemo(
    () =>
      (selectedCase?.judgments ?? []).filter(
        (j) => j.documentId === selectedDocumentId,
      ),
    [selectedCase, selectedDocumentId],
  );

  const judgedDocumentIds = useMemo(
    () => new Set((selectedCase?.judgments ?? []).map((j) => j.documentId)),
    [selectedCase],
  );

  /* ------------------------------------------------------------ loading -- */

  const reloadCases = useCallback(async () => {
    const loaded = await fetchCases(setId);
    setCases(loaded);
    setSelectedCaseId((current) =>
      current && loaded.some((c) => c.id === current)
        ? current
        : (loaded[0]?.id ?? null),
    );
  }, [setId]);

  const reloadSet = useCallback(async () => {
    const [loadedSet, loadedStaleness] = await Promise.all([
      fetchEvaluationSet(setId),
      fetchStaleness(setId),
    ]);
    setEvaluationSet(loadedSet);
    setStaleness(loadedStaleness);
    return loadedSet;
  }, [setId]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const loadedSet = await reloadSet();
        if (!active) return;
        await reloadCases();
        const [docs, compatible] = await Promise.all([
          fetchDatasetDocuments(loadedSet.datasetId, { limit: 100 }),
          fetchCompatiblePipelines(setId),
        ]);
        if (!active) return;
        setDocuments(docs.items);
        setDocumentTotal(docs.total);
        setPipelines(compatible);
      } catch (err: unknown) {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Failed to load evaluation set",
          );
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [setId, reloadSet, reloadCases]);

  // Debounced server-side document filtering, so the user searches the whole
  // corpus rather than only the page currently loaded.
  useEffect(() => {
    if (!evaluationSet) return;
    let active = true;
    const timer = window.setTimeout(() => {
      fetchDatasetDocuments(evaluationSet.datasetId, {
        q: documentFilter,
        limit: 100,
      })
        .then((docs) => {
          if (!active) return;
          setDocuments(docs.items);
          setDocumentTotal(docs.total);
        })
        .catch((err: unknown) => {
          if (active) {
            setError(
              err instanceof Error ? err.message : "Failed to filter documents",
            );
          }
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [documentFilter, evaluationSet]);

  const openDocument = useCallback(
    async (documentId: string) => {
      if (!evaluationSet) return;
      setSelectedDocumentId(documentId);
      setDocumentWindow(null);
      try {
        const loaded = await fetchDocumentContent(
          evaluationSet.datasetId,
          documentId,
        );
        setDocumentWindow({
          content: loaded.content,
          start: loaded.start,
          length: loaded.length,
          truncated: loaded.truncated,
        });
      } catch (err: unknown) {
        setError(
          err instanceof Error ? err.message : "Failed to load the document",
        );
      }
    },
    [evaluationSet],
  );

  /* ---------------------------------------------------------- mutations -- */

  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }, []);

  const flash = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => setNotice(null), 2500);
  }, []);

  const addQuery = useCallback(
    (payload: { queryId?: string; queryText?: string }) =>
      run(async () => {
        const created = await createCase(setId, payload);
        await reloadCases();
        setSelectedCaseId(created.id);
        await reloadSet();
      }),
    [run, setId, reloadCases, reloadSet],
  );

  const markPassage = useCallback(
    (selection: {
      startOffset: number;
      endOffset: number;
      quote: string;
      grade: RelevanceGrade;
    }) =>
      run(async () => {
        if (!selectedCase || !selectedDocumentId) return;
        await createJudgment(selectedCase.id, {
          documentId: selectedDocumentId,
          startOffset: selection.startOffset,
          endOffset: selection.endOffset,
          grade: selection.grade,
          // Verified server-side against the canonical slice, so a viewer-side
          // offset bug fails loudly here instead of corrupting the benchmark.
          expectedQuote: selection.quote,
        });
        await reloadCases();
        await reloadSet();
        flash("Passage marked");
      }),
    [run, selectedCase, selectedDocumentId, reloadCases, reloadSet, flash],
  );

  const changeJudgment = useCallback(
    (judgment: Judgment, payload: { grade?: RelevanceGrade; note?: string }) =>
      run(async () => {
        await updateJudgment(judgment.id, payload);
        await reloadCases();
      }),
    [run, reloadCases],
  );

  const removeJudgment = useCallback(
    (judgment: Judgment) =>
      run(async () => {
        await deleteJudgment(judgment.id);
        await reloadCases();
        await reloadSet();
      }),
    [run, reloadCases, reloadSet],
  );

  const removeCase = useCallback(
    (evaluationCase: EvaluationCase) =>
      run(async () => {
        await deleteCase(evaluationCase.id);
        await reloadCases();
        await reloadSet();
      }),
    [run, reloadCases, reloadSet],
  );

  const toggleNoAnswer = useCallback(
    (evaluationCase: EvaluationCase) =>
      run(async () => {
        await updateCase(evaluationCase.id, {
          noRelevantPassage: !evaluationCase.noRelevantPassage,
        });
        await reloadCases();
        await reloadSet();
      }),
    [run, reloadCases, reloadSet],
  );

  const suggestCandidates = useCallback(
    (pipelineIds: string[]) =>
      run(async () => {
        if (!selectedCase || pipelineIds.length === 0) return;
        setCandidates(
          await fetchCandidates(setId, {
            queryText: selectedCase.queryText,
            pipelineIds,
            // Suggestions are scaffolding, so they run the default pipeline
            // rather than an ad-hoc config — the point is to find *somewhere to
            // look*, and what the user then marks is a canonical span that
            // carries no trace of how it was surfaced.
            searchConfig: toWireConfig(defaultPipeline()),
          }),
        );
      }),
    [run, selectedCase, setId],
  );

  // Accepting a suggestion stores an ordinary Dataset span; the suggesting
  // pipeline is not recorded on the set.
  //
  // Grading a suggestion that is already marked re-grades it rather than
  // marking it twice: the chips read as a choice, so changing the choice has to
  // be what changing the chip does. The server rejects a duplicate span, and
  // without this the second click surfaced that refusal as an error banner.
  const acceptCandidate = useCallback(
    (candidate: Candidate, grade: RelevanceGrade) =>
      run(async () => {
        if (!selectedCase) return;
        const marked = selectedCase.judgments.find(
          (judgment) =>
            judgment.documentId === candidate.documentId &&
            judgment.startOffset === candidate.startOffset &&
            judgment.endOffset === candidate.endOffset,
        );
        if (marked) {
          if (marked.grade === grade) return;
          await updateJudgment(marked.id, { grade });
        } else {
          await createJudgment(selectedCase.id, {
            documentId: candidate.documentId,
            startOffset: candidate.startOffset,
            endOffset: candidate.endOffset,
            grade,
          });
        }
        await reloadCases();
        await reloadSet();
      }),
    [run, selectedCase, reloadCases, reloadSet],
  );

  const repin = useCallback(
    () =>
      run(async () => {
        await repinCorpus(setId);
        await reloadSet();
        flash("Corpus re-pinned to the current Dataset preparation");
      }),
    [run, setId, reloadSet, flash],
  );

  return {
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
    addQuery,
    markPassage,
    changeJudgment,
    removeJudgment,
    removeCase,
    toggleNoAnswer,
    suggestCandidates,
    acceptCandidate,
    repin,
  };
}
