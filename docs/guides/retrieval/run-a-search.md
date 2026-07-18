# Run a search

Run vector or keyword search against a completed pipeline run. A search selects
the run, and the server reads the collection and embedding provider from that
run rather than accepting an arbitrary model from the request.

Both methods use `POST /search` with the same shape; only `searchMethod`
differs. Each query input is persisted separately with its ordered results. For
how the methods work, see [Retrieval](../../concepts/retrieval.md).

## Vector search

Vector search is the `semantic` method. It requires a completed run whose
embedding provider is still reachable from the API container.

In the UI: on **Search**, select **Select pipeline results**, choose the run,
set the method to **Semantic (vector)**, enter a query, choose Top K, and submit.

```sh
curl -sS -X POST http://localhost:8000/search \
  -H 'Content-Type: application/json' \
  -d '{
    "configuration": { "runId": "<run-uuid>", "searchMethod": "semantic", "topK": 10 },
    "source": { "inputs": [{"id":"q1","text":"your query"}] }
  }'
```

The server embeds the query with the run's saved provider, searches its
collection, and filters points whose `pipeline_run_id` equals the run UUID.
Scores are Qdrant scores for the collection's distance (higher is better).

Do not judge relevance on a mock-backed run: mock query and chunk vectors are
random. `embedding` is accepted as a legacy alias for `semantic`.

## Keyword (BM25) search

Keyword search ranks chunk text in PostgreSQL and does not call an embedding
provider or Qdrant.

In the UI: select a completed run, choose **Keyword (BM25)**, enter a query, and
submit.

```sh
curl -sS -X POST http://localhost:8000/search \
  -H 'Content-Type: application/json' \
  -d '{
    "configuration": { "runId": "<run-uuid>", "searchMethod": "keyword", "topK": 10 },
    "source": { "inputs": [{"id":"q1","text":"exact product or legal term"}] }
  }'
```

The `pg_textsearch` `<@>` operator returns a **negated** BM25 score, so a lower /
more-negative raw score is a better match — the opposite of Qdrant, RRF, and
rerankers. If the migration that creates the BM25 extension/index failed, this
path cannot run; inspect the `migrate` and `postgres` logs.

## Response

The response is `{"status":"success","results":[...]}`. Hits include the query
ID/text, score, chunk/document IDs, chunk index/text, dataset name, source URL,
and chunk metadata.

## Next

- Combine both methods with [hybrid search](configure-hybrid-search.md).
- Add [reranking](configure-reranking.md).
- [Compare](compare-searches.md) saved searches in Search Lab.
