import { Routes, Route, Navigate } from "react-router-dom";
import { AppShell } from "./components/shell/AppShell";
import SearchPage from "./pages/SearchPage";
import ProvidersPage from "./pages/ProvidersPage";
import DatasetsPage from "./pages/DatasetsPage";
import IndexingPage from "./pages/IndexingPage";
import EvaluationPage from "./pages/EvaluationPage";
import EvaluationSetBuilderPage from "./pages/EvaluationSetBuilderPage";
import EvaluationRunsPage from "./pages/EvaluationRunsPage";
import SettingsPage from "./pages/SettingsPage";

function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        {/* Search, Compare and History are tabs of one page, selected by
            `?tab=`; the old Search Lab route redirects to the Compare tab. */}
        <Route index element={<SearchPage />} />
        <Route path="providers" element={<ProvidersPage />} />
        <Route path="datasets" element={<DatasetsPage />} />
        <Route path="indexing" element={<IndexingPage />} />
        <Route
          path="ingestion-pipelines"
          element={<Navigate to="/indexing" replace />}
        />
        <Route
          path="pipeline-runs"
          element={<Navigate to="/indexing?tab=runs" replace />}
        />
        <Route
          path="search-comparison"
          element={<Navigate to="/?tab=compare" replace />}
        />
        {/* Evaluation: set list -> annotation workspace -> run results. */}
        <Route path="evaluation" element={<EvaluationPage />} />
        <Route path="evaluation/:setId" element={<EvaluationSetBuilderPage />} />
        <Route path="evaluation/:setId/runs" element={<EvaluationRunsPage />} />
        <Route path="settings" element={<SettingsPage />} />
      </Route>
    </Routes>
  );
}

export default App;
