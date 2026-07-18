# Product overview

Embeddorium is an open-source, local-first retrieval engineering workbench for
building, inspecting, and comparing RAG retrieval pipelines.

Most RAG prototypes hide ingestion and retrieval inside application code or a
collection of scripts. Embeddorium makes the pipeline explicit. Source
discovery, filtering, parsing, chunking, embedding, indexing, retrieval, fusion,
and reranking are configured and inspected as separate stages.

This helps retrieval engineers understand why a pipeline behaves as it does,
compare alternative configurations on the same data, and diagnose problems
without rebuilding the surrounding infrastructure.

Embeddorium focuses on retrieval engineering. It does not generate final RAG
answers or hide retrieval behind a chatbot interface.

## What you can do with Embeddorium

- Ingest websites and local XML documents into searchable datasets.
- Run the same dataset through different chunkers, embedding providers, and
  pipeline settings.
- Inspect source status, processing errors, provenance, and intermediate
  artifacts.
- Run vector, keyword, and hybrid retrieval.
- Optionally rerank hybrid results with a cross-encoder.
- Save searches and compare their rankings side by side.
- Extend ingestion and model integration through plugins.

## Core workflow

```text
source
  -> validate -> fetch -> filter -> parse -> chunk -> embed -> index
  -> search -> compare
```

An ingestion execution is stored as a **pipeline run**. Before processing
begins, the run captures the selected dataset, embedding provider, actor
configuration, vector-store settings, and similarity metric. The pipeline then
processes each source through a set of asynchronous, single-purpose actors.

Because a run stores configuration as a snapshot, changing a dataset or provider
later does not alter the recorded configuration of earlier runs. This is what
makes two runs comparable: each one records exactly how it was produced.

The resulting state remains inspectable:

- PostgreSQL stores datasets, providers, run state, provenance, chunks, and
  search history.
- The filesystem preserves raw and parsed source artifacts.
- Qdrant stores one vector point per chunk.
- Searches are persisted for later inspection and comparison.

## Where to go next

- Run the full flow with the [Quick start](../getting-started/quick-start.md).
- See [Use cases](use-cases.md) for concrete engineering tasks.
- Read [Scope and limitations](scope-and-limitations.md) before relying on any
  capability.
- Learn the model behind runs and searches in
  [Concepts](../concepts/datasets-and-sources.md) and
  [Architecture](../architecture/domain-model-and-persistence.md).
