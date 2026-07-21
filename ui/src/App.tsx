import { Routes, Route } from "react-router-dom";
import Layout from "./components/Layout";
import HomePage from "./pages/HomePage";
import ProvidersPage from "./pages/ProvidersPage";
import DatasetsPage from "./pages/DatasetsPage";
import IngestionPipelinesPage from "./pages/IngestionPipelinesPage";
import PipelineRunsPage from "./pages/PipelineRunsPage";
import SearchComparisonPage from "./pages/SearchComparisonPage";
import EvaluationPage from "./pages/EvaluationPage";
import EvaluationSetBuilderPage from "./pages/EvaluationSetBuilderPage";
import EvaluationRunsPage from "./pages/EvaluationRunsPage";

function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="providers" element={<ProvidersPage />} />
        <Route path="datasets" element={<DatasetsPage />} />
        <Route
          path="ingestion-pipelines"
          element={<IngestionPipelinesPage />}
        />
        <Route path="pipeline-runs" element={<PipelineRunsPage />} />
        <Route path="search-comparison" element={<SearchComparisonPage />} />
        {/* Evaluation: set list -> annotation workspace -> run results. */}
        <Route path="evaluation" element={<EvaluationPage />} />
        <Route path="evaluation/:setId" element={<EvaluationSetBuilderPage />} />
        <Route path="evaluation/:setId/runs" element={<EvaluationRunsPage />} />
      </Route>
    </Routes>
  );
}

export default App;
