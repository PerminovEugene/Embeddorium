# Configure chunking

Chunking is the one pipeline stage the UI exposes as a user-selectable plugin
list, which makes it the natural place to experiment. Chunk boundaries strongly
affect retrieval, so changing the chunker is a common first comparison.

## Available chunkers

| Chunker | Notes |
| --- | --- |
| `text_markdown` | Default. Markdown-aware splitting. |
| `text_fixed` | Fixed-size splitting. |
| `text_recursive` | Recursive character splitting. |
| `text_section` | Section-oriented splitting. |
| `text_sentence` | Sentence-oriented splitting. |
| `text_sliding_window` | Overlapping window splitting. |
| `legal_xml` | Section-oriented chunks for recognized legal acts; falls back to markdown chunking otherwise. |

Each chunker declares its own settings fields. Read the exact keys, defaults, and
bounds for the installed chunkers from the API rather than guessing:

```sh
curl -sS http://localhost:8000/chunkers
```

## Select a chunker on a run

Chunker choice and settings live in the run's `chunk_document` block. Settings
are nested under `settings` and use the `FieldSpec.key` values from
`GET /chunkers`:

```sh
curl -sS -X POST http://localhost:8000/pipeline-runs \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "chunker-compare-recursive",
    "datasetId": "<dataset-uuid>",
    "actorSettings": {
      "embed_chunks": { "provider": "<embedding-provider-uuid>", "similarity": "cosine" },
      "chunk_document": { "chunker": "text_recursive", "settings": { "chunk_size": 800, "chunk_overlap": 100 } }
    }
  }'
```

## Compare chunking choices

Create separate runs over the same dataset that differ only in the
`chunk_document` block. Each run records its chunker and settings in the
snapshot, so you can search each run and compare rankings in
[Search Lab](../retrieval/compare-searches.md). Because the collection is named
per dataset, reuse the same dataset only when the embedding dimension and
distance are unchanged; otherwise use a distinct dataset name (see
[Scope and limitations](../../product/scope-and-limitations.md)).

## Notes

Discovery is cached per process. A newly added chunker appears only after the
`server` and `worker-chunk-document` services restart. To write one, see
[Add a parser or chunker](../extensions/add-a-parser-or-chunker.md).
