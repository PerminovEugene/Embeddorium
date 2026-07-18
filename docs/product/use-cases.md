# Use cases

Concrete retrieval-engineering tasks Embeddorium supports today.

## Validate an ingestion pipeline

Use the mock provider to exercise source validation, fetching, filtering,
parsing, chunking, queue handoffs, PostgreSQL persistence, and Qdrant upserts
without operating a model server.

## Compare chunking choices

Create separate pipeline runs over the same dataset with different chunker
plugins and settings. Each run stores its selected chunker and settings in the
actor configuration snapshot, so results stay attributable to a configuration.
See [Configure chunking](../guides/ingestion/configure-chunking.md).

## Compare retrieval strategies

Run vector, keyword, and hybrid searches against a completed run. Searches are
persisted, and Search Lab can place saved results side by side by chunk,
document, or rank. See [Compare searches](../guides/retrieval/compare-searches.md).

## Debug failed retrieval

Trace a poor result back through the retrieved chunks, their metadata and
provenance, the parser output on disk, the embedding provider snapshot, and the
ranking stages. Use **Indexing Runs** to inspect target status, errors, skip
reasons, and chunk counts.

## Build domain-specific ingestion

Add custom parsers and chunkers that preserve domain structure. The local XML
path already includes a Juurakt-aware parser and a `legal_xml` chunker that
emits section-oriented chunks for Estonian legal acts and falls back to markdown
chunking otherwise. See [Ingest local XML](../guides/ingestion/ingest-local-xml.md).

## Test remote embedding backends

Configure Ollama or an OpenAI-compatible endpoint as a provider, then select it
for a run or for manual text-to-text embedding comparison on the Search page.

## Evaluate retrieval changes

Current comparison is manual and score-aware but not metric-based: Search Lab
shows how rankings differ, but Embeddorium does not compute relevance metrics.
Automated evaluation is out of scope today — see
[Scope and limitations](scope-and-limitations.md).
