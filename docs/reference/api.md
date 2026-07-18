# API reference

The backend is a FastAPI application (app title *Embeddings Matcher API*). It
publishes interactive, always-current OpenAPI documentation, which is the
authoritative schema:

- Swagger UI: <http://localhost:8000/docs>
- OpenAPI JSON: <http://localhost:8000/openapi.json>

This page summarizes the endpoints and their purpose. Request and response models
use camelCase aliases; nested run snapshots and plugin `FieldSpec.key` values
remain snake_case. There is no authentication.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Liveness check |
| GET | `/datasets` | List datasets |
| POST | `/datasets` | Create a dataset |
| GET | `/datasets/{id}` | Fetch a dataset |
| PUT | `/datasets/{id}` | Replace a dataset |
| DELETE | `/datasets/{id}` | Delete a dataset |
| GET | `/providers` | List providers |
| POST | `/providers` | Create a provider |
| GET | `/providers/{id}` | Fetch a provider |
| PUT | `/providers/{id}` | Replace a provider |
| DELETE | `/providers/{id}` | Delete a provider |
| GET | `/providers/configs` | Discovered provider adapters and form metadata |
| GET | `/pipeline-runs` | List runs, newest first |
| POST | `/pipeline-runs` | Create a `pending` run (snapshot only) |
| GET | `/pipeline-runs/{id}` | Fetch a run |
| POST | `/pipeline-runs/{id}/launch` | Launch or relaunch a run |
| PATCH | `/pipeline-runs/{id}` | Manually update run status |
| GET | `/pipeline-runs/{id}/targets` | Paginated crawl targets (`limit`, `offset`) |
| DELETE | `/pipeline-runs/{id}` | Delete a run |
| GET | `/actor-configs` | Actor plugin field metadata |
| GET | `/chunkers` | Chunker plugin field metadata |
| GET | `/source-files` | List directories and `.xml` files under `path` |
| POST | `/search` | Run one retrieval strategy for one or more queries |
| GET | `/searches` | List saved searches (without hits) |
| GET | `/searches/{id}` | Fetch a saved search with ordered results |
| POST | `/compare` | Manual text-to-text embedding comparison |

Common errors: `400` for invalid provider/run/search configuration, `404` for
unknown records, and `409` when launching an already-running run. Malformed
generic actor blocks during run creation are logged and replaced with defaults
rather than rejected.

## Examples

### Create a dataset

```sh
curl -sS -X POST http://localhost:8000/datasets \
  -H 'Content-Type: application/json' \
  -d '{"name":"example","sourceType":"web","url":"https://example.com"}'
```

### Create and launch a run

```sh
curl -sS -X POST http://localhost:8000/pipeline-runs \
  -H 'Content-Type: application/json' \
  -d '{"name":"r1","datasetId":"<uuid>","actorSettings":{"embed_chunks":{"provider":"<uuid>","similarity":"cosine"}}}'

curl -sS -X POST http://localhost:8000/pipeline-runs/<run-uuid>/launch
```

### Search

```sh
curl -sS -X POST http://localhost:8000/search \
  -H 'Content-Type: application/json' \
  -d '{
    "configuration": { "runId": "<run-uuid>", "searchMethod": "keyword", "topK": 10 },
    "source": { "inputs": [{"id":"q1","text":"applicable tax rate"}] }
  }'
```

The response is `{"status":"success","results":[...]}`. Hits include the query
ID/text, score, chunk/document IDs, chunk index/text, dataset name, source URL,
and chunk metadata. See [Retrieval](../concepts/retrieval.md) for method
semantics and the [retrieval guides](../guides/retrieval/run-a-search.md) for
hybrid and reranking parameters.
