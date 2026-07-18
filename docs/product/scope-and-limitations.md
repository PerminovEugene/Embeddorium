# Scope and limitations

This page is the canonical description of what Embeddorium does and does not do
today. It describes the current repository, not commitments about future
versions. For a compact capability matrix, see
[Supported capabilities](../reference/supported-capabilities.md).

## Current scope

Goals that the implementation demonstrates:

- Make ingestion stages independently inspectable and testable.
- Save enough run configuration to reproduce which dataset, chunker, provider,
  collection, and similarity metric were used.
- Keep embedding providers replaceable through discovered adapters.
- Make vector, keyword, and hybrid retrieval comparable on the same data.
- Tolerate at-least-once message delivery through status claims, outbox dedup
  keys, natural-key upserts, and stable Qdrant point IDs.
- Keep model execution outside the backend containers, except for the trivial
  in-process mock provider.

## Non-goals

- Hosted multi-user operation or public internet exposure.
- An authenticated API or role/permission model.
- A general-purpose file ingestion system; local ingestion is XML-only today.
- Elasticsearch/OpenSearch; keyword retrieval uses PostgreSQL BM25.
- In-process Torch, ONNX, or sentence-transformer model serving.
- Automated retrieval evaluation metrics, relevance labels, or answer-quality
  judging.
- A chatbot product.

## Implementation limitations

- Local ingestion enumerates only `*.xml`; the source browser also exposes only
  directories and XML files.
- Built-in web parsing supports HTML/XHTML, plain text, and XML. The parser
  selector displays `pdf`, but no PDF parser plugin exists.
- `follow_child_links` is enforced, while `max_depth` and `follow_cross_domain`
  are stored but not enforced. The validation strategy always rejects discovered
  cross-origin URLs.
- Every web and local source passes through the keyword filter. With empty
  include/exclude lists the filter passes all content.
- Collections are named per dataset, not per run. If a collection already
  exists, `VectorStore.create_collection` does not recreate it with a new
  dimension or distance, so incompatible runs require a distinct dataset name or
  collection cleanup.
- Workers ship as one process and one thread per actor. There is no
  application-level embedding concurrency limiter or ingestion backpressure.
- The OpenAI embedding client does not configure an explicit HTTP timeout. The
  Ollama embedding client relies on its underlying library's timeout behavior.
- Search persistence is best-effort: a search can succeed even if saving its
  history fails.

## Deployment and security limitations

- The API and infrastructure ports are unauthenticated or use local default
  credentials. The Docker Compose stack is not hardened for untrusted networks.
- There is no documented backup, upgrade, compatibility, or data-retention
  policy.

See [Security and deployment](../architecture/security-and-deployment.md) for
the full boundary description.

## Incomplete or experimental

- **Search comparison as evaluation.** Search Lab compares returned ranks and
  scores but provides no relevance labels, Recall@K, MRR, nDCG, or regression
  evaluation. This is inspection and comparison, not evaluation.
- **MCP server and agent.** A `mcp` service and `agent` prototype exist in the
  repository, but `backend/mcp/server.py` is incomplete and cannot currently be
  imported. The supported entry points are the web UI and the REST API.
