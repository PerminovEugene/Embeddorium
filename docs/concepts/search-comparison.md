# Search comparison

**Search Lab** is the UI for comparing searches that were already executed and
persisted by `POST /search`. It does not run retrieval itself and it does not
compute relevance metrics. It is a tool for *inspection and comparison*, not an
evaluation framework.

## The persisted-search model

Every query input is saved as one `searches` row containing its selected run,
strategy, Top K, optional reranker configuration, and the returned hit list in
its original order. Because results are stored in ranked order, the array index
is the rank the UI displays. Saving is best-effort, so a search can succeed even
if its history write fails.

## Comparison rules

- Selected searches must report the same dataset name.
- By default they must also use the same query text.
- **Allow different inputs** relaxes the query-text rule while keeping the
  dataset-name rule.

## Views

- **By chunk** — merges identical `chunkId` values and shows where each selected
  search ranked that chunk. When `chunkId` is missing, the UI falls back to
  document ID plus chunk index.
- **By document** — groups the combined chunk rows by source URL or document ID.
- **By rank** — places the result at each stored position from every selected
  search next to one another.

## Reading scores

Scores are displayed but not normalized across methods. A BM25 raw score, Qdrant
similarity score, RRF score, and reranker score do not share one scale, and BM25
uses a lower-is-better convention. Compare rankings and which chunks appear, not
score magnitudes. See [Retrieval](retrieval.md#comparing-scores-across-strategies).

## What this is not

Search Lab has no golden query sets, relevance judgments, or retrieval metrics
such as Recall@K, MRR, or nDCG. Automated evaluation is out of scope today; see
[Scope and limitations](../product/scope-and-limitations.md). For the guided
workflow, see [Compare searches](../guides/retrieval/compare-searches.md).
