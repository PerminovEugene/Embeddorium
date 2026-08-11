# Embeddorium

Embeddorium is an open-source, local-first retrieval engineering workbench for
building, inspecting, comparing, and evaluating RAG retrieval pipelines.

Most RAG prototypes hide ingestion and retrieval inside application code. Embeddorium
makes the pipeline explicit: source discovery, filtering, parsing, chunking, embedding,
indexing, retrieval, fusion, reranking, and evaluation are configured and inspected as
separate stages.

Embeddorium stops at retrieval. It does not generate answers and does not wrap retrieval
in a chatbot.

## The core idea: corpus and index are separate

The design that shapes everything else is the split between a **dataset** and a
**pipeline**.

| | Dataset | Pipeline |
| --- | --- | --- |
| Owns | Sources, fetching, filtering, parsing, canonical documents | Chunks, embeddings, the vector index |
| Configured by | `datasets.prep_config` | `pipeline_runs.actor_configs` |
| Started by | `POST /datasets/{id}/prepare` | `POST /pipeline-runs/{id}/launch` |
| May fetch or parse? | yes | never |
| May chunk or embed? | never | yes |

```text
Dataset --prepare--> canonical documents --+-- Pipeline A (chunker X) --> index A --> search
                                           +-- Pipeline B (chunker Y) --> index B --> search
                                           +-- Evaluation set (relevance judgments)
```

A dataset is prepared **once**. Many pipelines then index that same prepared corpus with
different chunkers, providers, and settings. Because ground truth is annotated against the
canonical documents rather than against any pipeline's chunks, one annotation effort scores
every pipeline you ever build from that dataset — including pipelines that do not exist yet.

## What you can do

- Ingest websites and local XML into a reusable prepared corpus.
- Index one prepared corpus through many pipelines with different chunkers and embedding
  providers, each carrying a full configuration snapshot.
- Inspect per-source status, errors, skip reasons, provenance, and the raw/parsed artifacts
  on disk.
- Run vector/semantic, keyword/BM25, or hybrid retrieval with independent candidate limits,
  selectable RRF, DBSF, weighted, or union fusion, and optional cross-encoder reranking.
- Compare persisted searches side by side by chunk, document, or rank.
- Build a reusable retrieval benchmark and score pipelines on Hit Rate, Recall, MRR, nDCG,
  and Passage Coverage — see [Evaluation](evaluation.md).
- Extend ingestion and model integration with plugins — no central registry to edit.
- Drive the whole lifecycle from an agent over [MCP](mcp-server.md).

## Use cases

| Task | How |
| --- | --- |
| Validate an ingestion pipeline end to end | Use the `mock` provider to exercise every stage without a model server |
| Compare chunking choices | Several pipelines over one prepared dataset, differing only in `chunk_document` |
| Compare retrieval strategies | Vary retrieval mode, candidate depths, fusion strategy, reranking, and final result count against the same pipeline, then compare on the Search page's Compare tab |
| Debug a bad result | Trace a hit back through chunk metadata, parsed text on disk, and the provider snapshot |
| Measure a change | [Annotate](evaluation.md#annotate) relevant passages once, then run an evaluation across pipelines |
| Build domain-specific ingestion | Add a parser or chunker; the `legal_xml` chunker is a worked example |
| Test remote embedding backends | Configure Ollama or an OpenAI-compatible endpoint as a provider |

## Scope and limitations

This describes the current repository, not future commitments.

### Non-goals

- Hosted multi-user operation or public internet exposure.
- Authentication, authorization, or a permission model.
- General-purpose file ingestion — local ingestion is XML-only.
- Elasticsearch/OpenSearch — keyword retrieval uses PostgreSQL BM25.
- In-process Torch, ONNX, or sentence-transformer model serving.
- Answer-generation evaluation (factuality, faithfulness, answer similarity).
- A chatbot product.

### Known limitations

- Local ingestion enumerates only `*.xml`, and the source browser exposes only directories
  and XML files.
- Built-in parsing supports HTML/XHTML, plain text, and XML. The parser selector offers
  `pdf`, but no PDF parser exists.
- `follow_child_links` and `max_depth` are enforced. Root sources are depth `0`, while
  `follow_cross_domain` is stored but not enforced; crawling remains same-origin.
- Qdrant collections are named per **dataset and embedding model**, not per pipeline
  (`<QDRANT_COLLECTION_BASE>_<dataset-name>_<provider>_<model>_d<dim>`). The dimension is read
  from the provider at run creation, so switching models — or resizing one behind an unchanged
  name — gives a run its own collection. Creation fails with 503 if the provider is unreachable,
  since a guessed dimension would name a second collection for the same model. An existing collection is never recreated with a
  different vector size or distance; if one is somehow reused at another dimension the embed
  actor fails with `VectorDimensionMismatch` instead of an opaque Qdrant error.
- Workers ship as one process and one thread per actor. There is no embedding concurrency
  limiter or ingestion backpressure.
- The OpenAI embedding client sets no explicit HTTP timeout; the Ollama client relies on its
  library's default.
- Search history persistence is best-effort — a search succeeds even if saving it fails.
- The API and infrastructure ports are unauthenticated and use local default credentials.
  The Compose stack is not hardened for untrusted networks.
- There is no documented backup, upgrade, or data-retention policy, and no configured CI
  workflow.

### Experimental

**Agent.** The `agent` package is an MCP-dependent LangGraph prototype. The `mcp` service
itself covers the full lifecycle — see [MCP server](mcp-server.md).

## Documentation

| Page | Contents |
| --- | --- |
| [Getting started](getting-started.md) | Install, quick start, local development, testing |
| [Architecture](architecture.md) | Services, the two workflows, ingestion and retrieval flow, domain model, security |
| [Providers](providers.md) | Model endpoints: provider types, capabilities, the Providers page, model scanning, |
| [Datasets](datasets.md) | The reusable corpus: sources, the Datasets page, preparation, `prep_config`, invalidation |
| [Ingestion](ingestion.md) | Pipelines, chunking, walkthroughs, troubleshooting |
| [Retrieval](retrieval.md) | Staged search configuration, retrieval methods, fusion algorithms, reranking, search comparison, and possible improvements |
| [Evaluation](evaluation.md) | Ground truth: annotating passages, corpus pinning, evaluation runs, hit matching, metrics |
| [Plugins](plugins.md) | The plugin model, the API contract, and how to add one |
| [MCP server](mcp-server.md) | Driving the lifecycle from an agent: connecting, tools, a worked example |
| [Reference](reference.md) | Environment variables, HTTP API, capabilities matrix, troubleshooting |

- [Contributing](../CONTRIBUTING.md)
- [Changelog](../CHANGELOG.md)
