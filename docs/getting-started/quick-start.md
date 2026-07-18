# Quick start

This walkthrough takes you through one complete flow: start the services,
create a provider and dataset, run an ingestion pipeline, check its status, and
run your first search.

It uses the **mock** embedding provider so no model server is required. Mock
vectors are random, so the goal here is to validate the end-to-end flow, not to
judge relevance. Use keyword (BM25) search for meaningful results with a mock
provider.

The steps below use the UI. Every action also has a REST equivalent — see the
[API reference](../reference/api.md).

## 1. Start the services

Follow [Installation](installation.md), then open <http://localhost:5173>.

## 2. Create a provider

Open **LLM Providers → Create new** and create:

- Provider type: **Mock**
- Model type: **Embedding**
- Name: `mock-embed`
- Vector dimension: keep the default unless you have a reason to change it

A provider is a saved model endpoint and capability. See
[Providers](../concepts/providers.md).

## 3. Create a dataset

Open **Datasets → Create new** and create a **Web** dataset with a reachable
URL. A dataset only names source locations; crawl, parse, chunk, and provider
settings belong to the pipeline run. See
[Datasets and sources](../concepts/datasets-and-sources.md).

## 4. Configure and launch a pipeline

Open **Pipelines → Create new**, select the dataset and the `mock-embed`
provider, and create the pipeline. For a bounded first run, turn **Follow child
links** off before creating it (the default is on).

Creating the pipeline saves a `pending` run with a full configuration snapshot;
it does not start work. Select the new pipeline and click its launch action. The
run becomes `running`.

To tune chunking or other stages, see
[Ingestion pipelines](../concepts/ingestion-pipelines.md).

## 5. Check ingestion status

Open **Indexing Runs** and select the run. The page polls a running job every
10 seconds and shows target status, errors or skip reasons, chunk counts, and
embedding progress.

The run reaches `completed` when no active target remains and every scheduled
embedding batch has finished. Failed or skipped targets stay visible and do not
by themselves block completion. If a run stays `running`, see
[Troubleshoot ingestion](../guides/ingestion/troubleshoot-ingestion.md).

Completed vectors appear in the Qdrant dashboard at
<http://localhost:6333/dashboard>, and source artifacts appear under
`tmp/pipeline_run/`.

## 6. Run your first search

Open **Search → Select pipeline results**, choose the completed run, enter a
query, select **Keyword (BM25)**, and submit. Semantic and hybrid modes work
mechanically with mock vectors, but their dense ranking is random.

Each query is persisted with its ordered results.

## 7. Continue

- Compare strategies in [Search Lab](../concepts/search-comparison.md).
- Learn how retrieval works in [Retrieval](../concepts/retrieval.md).
- Use a real embedding backend to judge relevance
  ([Providers](../concepts/providers.md)).
- Ingest local XML with
  [Ingest local XML](../guides/ingestion/ingest-local-xml.md).
