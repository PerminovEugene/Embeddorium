# Retrieval

**Retrieval** is the set of strategies Embeddorium uses to find chunks for a
query: dense vector search, BM25 keyword search, and hybrid fusion with optional
reranking. `POST /search` accepts one or more query texts and one strategy.
Every strategy is scoped to a [pipeline run](ingestion-pipelines.md), which fixes
the collection, embedding provider snapshot, and run ID used to filter results.

## Dense vector search

The server builds an embedding client from the run's provider snapshot, embeds
the query with L2 normalization, and asks the run's Qdrant collection for the
nearest points filtered by `pipeline_run_id`. The collection's configured
distance controls ranking, and the returned score is the Qdrant similarity
score (higher is better).

This is the `semantic` search method; `embedding` is accepted as a legacy alias.

## BM25 keyword search

PostgreSQL ranks `document_chunks.text` with the `pg_textsearch` `<@>` operator,
joining chunks to crawl targets for the selected run. Keyword search does not
call the embedding provider or Qdrant.

The raw operator score is negated, so a **lower / more-negative** score is a
better match. This is the opposite convention from Qdrant, RRF, and rerankers.

## Hybrid search and RRF

Hybrid search runs the dense and BM25 paths at the same `topK` depth and
combines their chunk rankings — not their raw scores — with Reciprocal Rank
Fusion:

```text
score(chunk) = sum(1 / (RRF_K + one_based_rank)),  RRF_K = 60
```

The fused list is sorted by descending RRF score, with chunk ID as a
deterministic tie-break, and cut to `topK`. `topK` is both the per-half
candidate depth and the final limit; there are no separate dense/sparse depths
or a configurable RRF constant in the current API.

## Reranking

Reranking is an optional second stage available only for hybrid search. A saved
`cross-encoder` provider scores each `(query, chunk text)` pair from the fused
pool, overwrites the score, sorts descending, and keeps `rerankerTopK`. Invalid
provider configuration is a request error. A runtime endpoint failure is logged
and degrades to the original hybrid order, capped to `rerankerTopK`. See
[Configure reranking](../guides/retrieval/configure-reranking.md).

## Comparing scores across strategies

Scores from different strategies do not share a scale: a BM25 raw score, a Qdrant
similarity score, an RRF score, and a reranker score are not comparable in
magnitude. Compare *rankings*, not score values. This matters most in
[Search comparison](search-comparison.md).

## Boundaries

Retrieval is synchronous in the API server. Missing or invalid run IDs, methods,
Top K values, or reranker configuration are HTTP errors. Embedding, Qdrant, and
BM25 runtime failures propagate from the request; only reranker failures degrade
gracefully. One `search_inputs` and one `searches` row are written per query;
this history write is best-effort and does not fail a search. For the full flow,
see [Retrieval flow](../architecture/retrieval-flow.md).
