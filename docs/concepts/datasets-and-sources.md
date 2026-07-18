# Datasets and sources

A **dataset** is a reusable source definition stored in PostgreSQL. A **source**
is one input target within it — a single web seed URL or a local file/directory
path. A dataset names *where* content comes from; crawl, filter, parse, chunk,
and provider settings are configured on a [pipeline run](ingestion-pipelines.md),
not on the dataset.

A dataset is one of:

```text
WebDataset   { id, name, source_type="web", url, created_at }
LocalDataset { id, name, source_type="local", paths[], created_at }
```

## Web sources

A web dataset stores only the seed URL. At launch, Embeddorium fetches the seed
page and can schedule discovered links from the same origin.

Discovered links are normalized by removing the query and fragment, lowercasing
scheme and host, removing default ports, and trimming a non-root trailing slash.
This normalization deduplicates URLs so the same source is not processed twice
within a run. The built-in validation strategy permits a seed and restricts
child links to the parent document's origin.

## Local sources

A local dataset stores paths relative to `SOURCE_ROOT` (default `sources`). Use
the UI source browser to select a file or directory; the browser rejects
traversal outside the source root.

At launch, directories are searched recursively for `*.xml` and files are queued
individually. The local validation plugin resolves each file to an absolute path
and records a `file://` identity for deduplication. General-purpose local file
ingestion is not supported — see
[Scope and limitations](../product/scope-and-limitations.md).

## Snapshots

Creating a pipeline run copies the dataset model into `pipeline_runs.dataset`.
Actors use that snapshot, so editing or deleting the original dataset does not
change existing runs. Because runs store JSON snapshots rather than foreign keys,
deleting a dataset does not cascade to its runs.

## Terminology beyond the dataset

Once a source is processed, downstream entities appear:

- **Document** — normalized parser output for one source.
- **Chunk** — a retrieval unit derived from a document.

Their persistence and lifecycle are described in
[Domain model and persistence](../architecture/domain-model-and-persistence.md).
