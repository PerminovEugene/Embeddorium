# Ingest a website

Create a web dataset and run an ingestion pipeline over it. This is the fastest
way to get searchable content.

## 1. Create a web dataset

In the UI, open **Datasets → Create new**, choose **Web**, and enter one seed
URL. With the API:

```sh
curl -sS -X POST http://localhost:8000/datasets \
  -H 'Content-Type: application/json' \
  -d '{"name":"example","sourceType":"web","url":"https://example.com"}'
```

If the URL has no `http://` or `https://` scheme, the launch seeder prepends
`https://`.

## 2. Create a pending run

Create an [embedding provider](../../concepts/providers.md) first, then create a
pipeline run. Run creation and launch are separate operations. Plugin field keys
inside `actorSettings` use the keys published by `GET /actor-configs`; chunker
settings are nested under `chunk_document.settings`.

```sh
curl -sS -X POST http://localhost:8000/pipeline-runs \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "example-web",
    "datasetId": "<dataset-uuid>",
    "actorSettings": {
      "embed_chunks": { "provider": "<embedding-provider-uuid>", "similarity": "cosine" },
      "chunk_document": { "chunker": "text_markdown", "settings": { "chunk_size": 1200, "chunk_overlap": 150 } },
      "schedule_discovered_links": { "followChildLinks": false }
    }
  }'
```

The response status is `pending`; the server has already copied the dataset and
provider into the run snapshot. Set `followChildLinks` to `false` for a bounded,
single-page first run.

## 3. Launch it

```sh
curl -sS -X POST http://localhost:8000/pipeline-runs/<run-uuid>/launch
```

Launch publishes one web seed message, sets `startedAt`, clears any earlier
`finishedAt`, and moves the run to `running`. Launching a currently running run
returns HTTP 409; pending, failed, and completed runs may be launched.

## 4. Monitor completion

```sh
curl -sS http://localhost:8000/pipeline-runs/<run-uuid>
curl -sS 'http://localhost:8000/pipeline-runs/<run-uuid>/targets?limit=50&offset=0'
```

The run completes when no active targets remain and completed embedding batches
reach the number scheduled. Target failures stay visible even after the run
reaches `completed`.

## Crawl scope

`follow_child_links` is enforced and restricts discovered links to the seed's
origin. `max_depth` and `follow_cross_domain` are stored but **not** enforced in
the current implementation. See
[Scope and limitations](../../product/scope-and-limitations.md).

If a run stalls or a source fails, see
[Troubleshoot ingestion](troubleshoot-ingestion.md).
