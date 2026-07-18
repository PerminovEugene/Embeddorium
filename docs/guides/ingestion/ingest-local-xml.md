# Ingest local XML

Local ingestion is XML-specific: the source browser and seeder list and recurse
over `*.xml` only. General-purpose local file ingestion is not supported.

## 1. Add XML files

Put XML files under the repository's `sources/` directory (configurable via
`SOURCE_ROOT`). Under Compose, this directory is bind-mounted into the workers.

## 2. Create a local dataset

Select a file or folder with the UI source browser; stored paths are relative to
the source root. With the API:

```sh
curl -sS -X POST http://localhost:8000/datasets \
  -H 'Content-Type: application/json' \
  -d '{"name":"local-laws","sourceType":"local","paths":["xml.2026.en"]}'
```

A directory is searched recursively for `*.xml`. An individual path with a suffix
is queued directly and validated for existence and readability. The browser
rejects traversal outside the source root. The API seeder accepts absolute paths
for administrative use, but Compose workers can read only paths visible inside
their containers.

## 3. Choose a chunker

For Estonian legal acts, the `legal_xml` chunker emits section-oriented chunks
using the Juurakt-aware parser and falls back to markdown chunking when the
input is not a recognized act. Select it in the pipeline's `chunk_document`
block. Other XML uses the format parser plus a text chunker. See
[Configure chunking](configure-chunking.md).

## 4. Create and launch the run

Create an embedding provider, then create and launch a pipeline run exactly as
for a web dataset — see steps 2–4 of
[Ingest a website](ingest-a-website.md). At launch, the server publishes one
message per matched local XML file.

## Notes

- A dataset only stores source paths. Chunker, provider, and other settings live
  on the run.
- Pipeline runs keep a dataset snapshot, so changing the dataset later does not
  change an existing run.
