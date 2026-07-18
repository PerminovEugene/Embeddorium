# Supported capabilities

A compact matrix of what Embeddorium supports today. Statuses:

- **Supported** — implemented and usable.
- **Experimental** — present but unstable or partial.
- **Incomplete** — code exists but does not work end to end.
- **Not supported** — explicitly out of scope today.

Narrative detail is in
[Scope and limitations](../product/scope-and-limitations.md).

## Sources and formats

| Capability | Status | Notes |
| --- | --- | --- |
| Web source (single seed URL) | Supported | Same-origin child links optional |
| Child-link following | Supported | `follow_child_links`; restricted to seed origin |
| `max_depth`, `follow_cross_domain` | Not supported | Stored but not enforced |
| Local XML files/directories | Supported | `*.xml` only, under `SOURCE_ROOT` |
| Other local file types | Not supported | Local ingestion is XML-only |

## Parsers

| Format | Status | Notes |
| --- | --- | --- |
| HTML / XHTML | Supported | Web responses |
| Plain text | Supported | Web responses |
| XML | Supported | Web and local |
| Estonian legal XML (Juurakt) | Supported | Used by the `legal_xml` chunker |
| PDF | Not supported | Listed in the selector; no parser plugin exists |

## Chunkers

| Chunker | Status |
| --- | --- |
| `text_markdown` (default), `text_fixed`, `text_recursive`, `text_section`, `text_sentence`, `text_sliding_window` | Supported |
| `legal_xml` | Supported |

## Embedding providers

| Provider type | Status | Notes |
| --- | --- | --- |
| `mock` | Supported | Random vectors; flow validation only |
| `ollama` | Supported | External/host service |
| `openai` (OpenAI-compatible) | Supported | No explicit client HTTP timeout |

## Reranking providers

| Capability | Status | Notes |
| --- | --- | --- |
| Cross-encoder over HTTP | Supported | Jina/Cohere-style contract; hybrid search only |

## Retrieval strategies

| Strategy | Status | Notes |
| --- | --- | --- |
| Vector (`semantic`) | Supported | Qdrant; `embedding` is a legacy alias |
| Keyword (`keyword`, BM25) | Supported | PostgreSQL `pg_textsearch` |
| Hybrid (RRF) | Supported | Fixed `RRF_K = 60`, single `topK` |
| Reranking | Supported | Hybrid only |

## Storage and infrastructure

| System | Status | Notes |
| --- | --- | --- |
| PostgreSQL 17 (system of record) | Supported | Custom image builds `pg_textsearch` |
| Qdrant (vector store) | Supported | One point per chunk |
| RabbitMQ + Dramatiq | Supported | One process/thread per actor |
| Elasticsearch / OpenSearch | Not supported | — |

## Interfaces and evaluation

| Capability | Status | Notes |
| --- | --- | --- |
| Web UI | Supported | — |
| REST API | Supported | See [API reference](api.md) |
| Plugin extension (chunkers, providers, parsers) | Supported | Chunkers selectable in UI; others need a frontend change |
| Search inspection & comparison (Search Lab) | Supported | Manual, score-aware |
| Relevance metrics (Recall@K, MRR, nDCG, …) | Not supported | No judgments or metrics |
| MCP server / agent | Incomplete | `backend/mcp/server.py` cannot be imported |

## Deployment

| Capability | Status | Notes |
| --- | --- | --- |
| Docker Compose (local/trusted network) | Supported | Only supported mode |
| Authentication / authorization | Not supported | Unauthenticated API |
| Public-internet / multi-user deployment | Not supported | Not hardened |
