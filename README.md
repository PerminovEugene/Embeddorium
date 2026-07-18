<div align="center">

<img src="docs/assets/embeddorium-logo.png" alt="Embeddorium" width="170">

# Embeddorium

**Build retrieval pipelines. Inspect every stage. Compare what works.**

Embeddorium is an open-source, local-first retrieval engineering workbench for
building, inspecting, and comparing RAG retrieval pipelines.

<p>
  <img src="https://img.shields.io/badge/retrieval-workbench-6F42C1" alt="Retrieval workbench">
  <img src="https://img.shields.io/badge/Version-0.1.0-2EA44F" alt="Version 0.1.0">
  <img src="https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white" alt="Python 3.11+">
  <img src="https://img.shields.io/badge/Docker%20Compose-supported-2496ED?logo=docker&logoColor=white" alt="Docker Compose">
  <img src="https://img.shields.io/badge/License-Apache%202.0-blue" alt="Apache 2.0 License">
</p>

</div>

## The problem

Most RAG systems expose the final answer but hide the retrieval decisions that
produced it. When retrieval returns the wrong chunk, the parsing, chunking,
embedding, indexing, fusion, and reranking that led there are buried inside
application code or a pile of notebooks. There is no good way to see the
intermediate artifacts, reproduce a run, or compare one configuration against
another.

## How Embeddorium helps

Embeddorium makes each stage of a RAG pipeline explicit and configurable, then
persists the intermediate artifacts so you can inspect them after a run. Source
discovery, filtering, parsing, chunking, embedding, indexing, retrieval, fusion,
and reranking are configured independently. You can run the same dataset through
different configurations, inspect what each stage produced, and compare
retrieval results side by side.

Embeddorium is **not** another chat-with-your-documents application. It does not
generate final RAG answers or hide retrieval behind a chatbot interface. It is a
workbench for retrieval engineering: configuring pipelines, inspecting their
intermediate artifacts, and comparing retrieval strategies.

## Features

Workflow-oriented, with each capability labeled by its current maturity.

- **Build ingestion pipelines** — Configure a pipeline as source, filter, parse,
  chunk, embed, and index stages, then run it asynchronously. _(Available)_
- **Inspect parsed documents and chunks** — Raw and parsed artifacts are stored
  on disk; run state, provenance, chunks, and errors are stored in PostgreSQL and
  browsable after a run. _(Available)_
- **Configure embedding and indexing** — Choose an embedding provider per run;
  vectors are stored in Qdrant, one point per chunk. _(Available)_
- **Run vector, lexical, and hybrid retrieval** — Semantic search over Qdrant,
  BM25 keyword search over PostgreSQL, and hybrid search that fuses both with
  Reciprocal Rank Fusion (RRF). _(Available)_
- **Rerank hybrid results** — Optionally pass the fused candidate set to a
  configured cross-encoder provider. _(Available)_
- **Compare saved retrieval configurations** — Save searches and compare their
  rankings in Search Lab by chunk, document, or rank. _(Available)_
- **Add custom parsers, chunkers, and providers** — Extend the pipeline through
  discovered plugins; the UI builds configuration forms from each plugin's
  declared fields. _(Available)_
- **Run locally with self-hosted infrastructure** — The full stack runs on your
  machine via Docker Compose. _(Available)_
- **MCP integration** — An MCP server path exists for exposing indexed knowledge
  to agents but is incomplete. _(Experimental)_
- **Automated retrieval evaluation** — Relevance judgments and metrics such as
  Recall@K, MRR, and nDCG. _(Planned — see [status](#project-status-and-roadmap))_

## Who it is for

Embeddorium is built for people who need to understand *why* retrieval works or
fails:

- AI and RAG engineers experimenting with retrieval configurations;
- backend engineers building retrieval systems;
- researchers and advanced developers evaluating retrieval strategies;
- teams building domain-specific retrieval pipelines.

## How it differs from generic RAG frameworks

Embeddorium is not trying to provide the best parser, embedding model, vector
database, or chatbot, and it does not replace ecosystems such as LangChain,
LlamaIndex, Docling, MinerU, Unstructured, or RAG-Anything. Its value is in
connecting retrieval components into inspectable, reproducible pipelines:

- **Pipeline introspection** — inspect what was fetched, what the parser
  produced, how the document was chunked, which metadata was preserved, and how
  vector, lexical, fusion, and reranking stages changed the ranking.
- **Reproducible experiments** — each run captures a snapshot of the dataset,
  parser, chunker, embedding, index, and search configuration, so earlier runs
  are not retroactively altered when you change a setting.
- **Local-first operation** — run against local datasets and self-hosted
  infrastructure, with no dependency on a proprietary hosted platform. Remote
  embedding and reranking providers are still supported.
- **Production-like ingestion** — asynchronous actors, persistent pipeline
  state, retryable jobs, idempotent upserts, and stable artifact identifiers make
  experiments closer to real ingestion systems than notebook-only demos.

## Pipeline

```text
Sources
  ↓
Parse
  ↓
Chunk
  ↓
Embed and index          ← intermediate artifacts persisted (Postgres, disk, Qdrant)
  ↓
Search   (vector · lexical · hybrid)
  ↓
Fuse     (Reciprocal Rank Fusion)
  ↓
Rerank   (optional cross-encoder)
  ↓
Inspect and compare      (Search Lab)
```

## Quick start

1. Install Docker Compose v2.

2. Prepare the environment:

```sh
git clone https://github.com/PerminovEugene/Embeddorium.git
cd Embeddorium
cp .env.docker .env
```

3. Start the containers:

```sh
docker compose up -d
```

4. Open the UI at `http://localhost:5173/`.

The [Quick start guide](docs/getting-started/quick-start.md) walks through a
complete ingestion and retrieval run using the built-in mock provider, so no
model server is required.

## Current limitations

Embeddorium is early software intended for local development and
experimentation on a trusted machine or private network.

- The API and infrastructure ports are unauthenticated; the stack is not
  hardened for untrusted networks.
- Local ingestion enumerates only `*.xml` files; general-purpose local file
  ingestion is not yet supported.
- Built-in web parsing supports HTML/XHTML, plain text, and XML. There is no PDF
  parser.
- Search Lab supports manual inspection and comparison only. There are no
  relevance labels or automated retrieval metrics.
- The MCP server is incomplete and is not a supported working flow.

See [Scope and limitations](docs/product/scope-and-limitations.md) for the full
list.

## Project status and roadmap

Embeddorium is at version 0.1.0. The canonical description of what is
implemented versus deferred lives in
[Scope and limitations](docs/product/scope-and-limitations.md), with a compact
matrix in [Supported capabilities](docs/reference/supported-capabilities.md).

Directional (not committed) work includes automated retrieval evaluation
(relevance judgments and metrics such as Recall@K, MRR, and nDCG), broader local
file ingestion, additional parser integrations, and completing the MCP path.
These are described as planned only where the repository already reflects them.

## Documentation

- [Installation](docs/getting-started/installation.md)
- [Quick start](docs/getting-started/quick-start.md)
- [Ingestion pipelines](docs/concepts/ingestion-pipelines.md)
- [Retrieval](docs/concepts/retrieval.md) and [Search comparison](docs/concepts/search-comparison.md)
- [Plugins](docs/concepts/plugins.md)
- [Architecture](docs/architecture/system-architecture.md)
- [Configuration](docs/reference/configuration.md) and [API](docs/reference/api.md)
- [Scope and limitations](docs/product/scope-and-limitations.md)
- [Supported capabilities](docs/reference/supported-capabilities.md)
- [Contributing](CONTRIBUTING.md)

Browse the full documentation in [docs/index.md](docs/index.md).

## License

Apache License 2.0. See [LICENSE.md](LICENSE.md).
