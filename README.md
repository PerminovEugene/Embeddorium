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

* **Declarative:** Define how your data should be ingested, processed, indexed, and searched. Embeddorium executes the pipeline, preserves every intermediate artifact, and makes each processing step available for inspection. Explicit configurations make retrieval workflows easier to reproduce, understand, compare, and debug.

* **Configuration-First:** Datasets, providers, ingestion pipelines, chunking strategies, embedding models, search methods, fusion, and reranking are all configured independently. Run the same data through different configurations without rewriting application code or rebuilding the entire retrieval stack.

* **Plugin-Based:** Extend Embeddorium with custom parsers, filters, chunkers, embedding providers, rerankers, and other pipeline components. When a data format, model provider, or processing strategy is not supported, add a plugin, refresh the UI, and use it as part of the same pipeline. Spend less time on integration boilerplate and more time improving retrieval.

* **Domain-Agnostic:** The core makes no assumptions about your documents. Any schema-, format-, or domain-specific behavior lives in plugins, which each actor keeps in a dedicated `custom/` folder. A few bundled plugins ship purely as references you can copy or delete — for instance the Estonian legal-act (`Juurakt`) processing chain (a [custom XML rendering profile](backend/plugins/parse_source/xml_markdown/profiles/README.md) plus a [custom chunker](backend/plugins/chunkers/custom/)). See the [worked example](docs/plugins.md#example-processing-estonian-legal-acts-juurakt). Embeddorium is not tied to any single domain.

* **Knowledge-Connected:** Turn websites, local files, and structured documents into searchable datasets for applications and AI agents. Use the built-in UI to configure pipelines and inspect retrieval behavior, then expose indexed knowledge through the HTTP API and MCP server.

* **Evaluation-Driven:** Build evaluation sets from real queries, mark expected relevant passages, and compare retrieval configurations using metrics such as Recall@K, MRR, and nDCG. Measure individual search cases or aggregate results across a dataset to understand which pipeline configuration performs best.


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

The [Quick start guide](docs/getting-started.md#quick-start) walks through a
complete ingestion and retrieval run using the built-in mock provider, so no
model server is required.

## Documentation

- [Installation](docs/getting-started.md#install)
- [Quick start](docs/getting-started.md#quick-start)
- [Ingestion pipelines](docs/ingestion.md#pipelines)
- [Retrieval](docs/retrieval.md)
- [Plugins](docs/plugins.md)
- [Architecture](docs/architecture.md)
- [Configuration](docs/reference.md#environment-variables) and [API](docs/reference.md#http-api)
- [Scope and limitations](docs/index.md#scope-and-limitations)
- [Supported capabilities](docs/reference.md#supported-capabilities)
- [Contributing](CONTRIBUTING.md)

Browse the full documentation in [docs/index.md](docs/index.md).

## License

Apache License 2.0. See [LICENSE.md](LICENSE.md).
