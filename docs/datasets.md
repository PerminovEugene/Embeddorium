# Datasets

A **dataset** is the reusable corpus boundary. It owns where content comes from — a web seed
URL or local file paths — and everything about turning that into canonical parsed documents:
validation, fetching, filtering, parsing, and how far discovered links are followed. It owns
nothing about how those documents are chunked, embedded or indexed; that belongs to a
[pipeline](ingestion.md#pipelines).

```text
sources --prepare--> canonical documents --+-- pipeline A (chunker X) --> index A
                                           +-- pipeline B (chunker Y) --> index B
                                           +-- evaluation set (relevance judgments)
```

A dataset is prepared **once**, and any number of pipelines then index that same prepared
corpus. Three things fall out of that split — the design decision the rest of Embeddorium
follows from, described in [the core idea](index.md#the-core-idea-corpus-and-index-are-separate):

- **Fetching happens once.** Re-chunking a 4 000-page crawl costs no HTTP requests.
- **Comparisons are honest.** Two pipelines over one prepared corpus differ only in what you
  changed; neither can quietly have crawled a different set of pages.
- **Annotation is reusable.** Ground truth is a character span in a *canonical document*, not
  in some pipeline's chunk, so one annotation effort scores every pipeline built from that
  dataset — including ones that do not exist yet.

The boundary is enforced, not conventional: preparation may fetch and parse but never chunks
or embeds, and a pipeline may chunk and embed but can never fetch or parse. Launching a
pipeline against a dataset that is not prepared is refused with a `409`.

## Dataset types

| | Web | Local |
| --- | --- | --- |
| Source config | One seed URL | A list of paths under `SOURCE_ROOT` |
| Input formats | HTML/XHTML, XML, plain text | **XML only** |
| Crawling | Follows discovered links, same-origin, depth-limited | None |

### Web datasets

The source configuration of a web dataset is a **single seed URL**. If it has no `http://` or
`https://` scheme, `https://` is prepended when preparation seeds it.

Everything else about the crawl — whether discovered links are followed, and how deep — is
[preparation config](#preparation-config), not part of the dataset's identity. See
[Crawl scope](#crawl-scope) for what the resulting corpus will contain.

### Local datasets

The source configuration of a local dataset is a list of paths relative to `SOURCE_ROOT`
(default `sources/`, which Compose bind-mounts into every worker as `/app/sources`).

> **Local ingestion is XML-only.** Directory entries are searched for `*.xml`, the UI source
> browser lists only directories and `.xml` files, and the local fetch strategy always labels
> its output as XML. There is no general-purpose local file ingestion — see
> [Known limitations](index.md#known-limitations).

At preparation time each configured path is resolved against the source root and classified:

| Entry | Handling |
| --- | --- |
| An existing directory | Searched **recursively** for `*.xml`; one source per matched file |
| A path with a suffix | Queued directly, even if the file is missing — validation then rejects it |
| A path with no suffix that is not a directory | Logged and skipped, contributing no sources |

Each file is then resolved to an absolute path, recorded as `file://<absolute path>` for
dedup, and read as UTF-8. Anything that is not an existing readable file is skipped with
`file_not_found` or `file_not_readable`.

The API accepts absolute paths as an administrative escape hatch, but workers can only read
what is mounted inside their containers, so a host path outside the mount will not resolve.
Paths that escape the source root are rejected with a `400`.

## Create a dataset

Creating a dataset only records its sources. Nothing is fetched, and the dataset starts at
`not_prepared`.

<img src="assets/screenshots/create_dataset.png" alt="The Datasets page: the Configuration tab of a new web dataset, with Name, Source type and URL">

In the UI, press **New dataset** on the **Datasets** page and fill in three things: a
**Name**, the **Source type** (Web or Local), and either a **URL** or, for a local dataset,
a selection in the **Files & folders** browser. The name is also what the Qdrant collection
of any pipeline built from this dataset is named after, so pick something you will still
recognise in a pipeline dropdown later.

> The form is **read-only once the dataset exists**. The UI offers no way to change a saved
> dataset's name, source type, URL or paths — editing is API-only (`PUT /datasets/{id}`); in
> the UI, delete and recreate. **Delete** removes the dataset row, everything that cascades
> from it, and its on-disk artifact tree.

The same lifecycle over the API — create, configure, prepare, verify:

```sh
DATASET=$(curl -sS -X POST http://localhost:8000/datasets \
  -H 'Content-Type: application/json' \
  -d '{"name":"example","sourceType":"web","url":"https://example.com"}' \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')

# bound the crawl before the first run, so you are not waiting on a site-wide crawl
curl -sS -X PUT "http://localhost:8000/datasets/$DATASET/prep-config" \
  -H 'Content-Type: application/json' \
  -d '{"schedule_discovered_links": {"follow_child_links": true, "max_depth": 1}}'

curl -sS -X POST "http://localhost:8000/datasets/$DATASET/prepare"
curl -sS "http://localhost:8000/datasets/$DATASET/corpus"
```

A local dataset is created the same way with `sourceType` and `paths`:

```sh
curl -sS -X POST http://localhost:8000/datasets \
  -H 'Content-Type: application/json' \
  -d '{"name":"local-laws","sourceType":"local","paths":["xml.2026.en"]}'
```

The whole lifecycle is also available to an agent — see
[MCP server → Datasets](mcp-server.md#datasets--toolsdatasetspy).

## The Datasets page

A registry on the left and a four-tab workspace on the right. The last three tabs are
disabled until a dataset is selected.

| Tab | What it does | Covered in |
| --- | --- | --- |
| Configuration | The dataset's identity and sources | [Create a dataset](#create-a-dataset) |
| Preparation | The preparation config and the button that runs it | [Preparation](#preparation) |
| Preparation results | One row per source: outcome, detail, artifact paths | [Preparation results](#preparation-results) |
| Source artifacts | A reader for the raw and parsed text of each source | [Source artifacts](#source-artifacts) |

The registry shows each dataset's preparation status, not just the detail view, because that
status decides whether a pipeline can index it at all. While any dataset is preparing, the
page refreshes on its own; nothing polls when nothing is running.

## Preparation

Preparation turns configured sources into canonical parsed documents. For each source it:

1. **validates** the source — normalizes the URL or resolves the path, and drops duplicates;
2. **fetches** it (or reads the file) and stores the raw bytes;
3. **filters** it against the keyword relevance gate;
4. **parses** it into canonical text, and extracts discovered links;
5. **schedules** in-scope discovered links back onto the frontier.

It creates **no chunks, no embeddings and no vector collections**. A dataset can be fully
prepared before a single pipeline or provider exists.

<img src="assets/screenshots/prepare_dataset.png" alt="The Preparation tab: the status badge above the five-stage preparation chain, with Save config and Prepare dataset at the bottom">

On the **Preparation** tab, **Prepare dataset** saves the form *first* and then starts the
run, so what executes is exactly what is on screen. **Save config** persists the form without
running anything, and tells you the prepared corpus is now stale.

Over the API, `prepare` takes no body — it runs whatever config is **stored**, so `PUT` the
config first:

```sh
curl -sS -X POST http://localhost:8000/datasets/<dataset-uuid>/prepare
curl -sS http://localhost:8000/datasets/<dataset-uuid>
```

The call is asynchronous: it returns as soon as the seed messages are queued, with the dataset
flipped to `preparing`. Poll `GET /datasets/{id}` until it settles.

> **Preparing again is destructive.** Every run first purges the previous one's documents,
> chunks and vectors. Read
> [Invalidation and re-preparation](#invalidation-and-re-preparation) before re-preparing a
> dataset you have annotated.

### Lifecycle

```text
not_prepared -> preparing -> prepared | prepared_with_errors | failed
```

| Status | Badge | Meaning |
| --- | --- | --- |
| `not_prepared` | neutral | Never prepared, or invalidated since. Pipelines cannot index it |
| `preparing` | accent | A run is in flight. Config edits and a second prepare are refused with `409` |
| `prepared` | green | Every source reached a terminal state with no permanent failure |
| `prepared_with_errors` | amber | Finished, but at least one source failed permanently. **Still indexable** — the parsed documents are usable, and the badge stays amber so a partial corpus is not mistaken for a complete one |
| `failed` | red | Preparation could not be started at all |

Only `prepared` and `prepared_with_errors` are indexable.

`failed` is narrower than it looks: it is written only when the `prepare` request itself could
not seed work — an unsupported `source_type` (`400`) or a broker that refused the enqueue
(`503`). Both roll the status back so a transient outage cannot wedge a dataset in `preparing`
forever. A run whose *sources* all fail still ends at `prepared_with_errors`; a run whose
worker chain stalls stays in `preparing` — see [Troubleshooting](#troubleshooting).

## Preparation config

Everything about turning sources into documents lives in the dataset's `prep_config`, a
per-actor object read and replaced with `GET`/`PUT /datasets/{id}/prep-config`. Keys are
snake_case, both for the blocks and for the fields inside them.

**Common to both source types:**

| Block | Field | Default | Controls |
| --- | --- | --- | --- |
| `validate_source` | `dedup` | `true` | Drop a source this dataset has already processed or queued. See [Crawl scope](#crawl-scope) |
| `parse_source` | `parser` | `"auto"` | Force a parser instead of selecting by content type |
| `filter_documents` | `enabled` | `true` | The keyword relevance gate. When off, every document passes |
| | `keywords` | `""` | Comma-separated **include** list |
| | `exclude_keywords` | `""` | Comma-separated **exclude** list |

**Web only:**

| Block | Field | Default | Controls |
| --- | --- | --- | --- |
| `validate_source` | `normalize_urls` | `true` | Normalize a URL before using it as the dedup key. Local paths are always resolved to their absolute form |
| `fetch_source` | `verify_tls` | `true` | Verify TLS certificates. Turning it off opts into insecure TLS |
| | `timeout_seconds` | `30` | HTTP read timeout |
| | `allowed_content_types` | `""` | Comma-separated allowlist *narrowing* the parser registry's supported types. Empty means no extra restriction |
| `schedule_discovered_links` | `follow_child_links` | `true` | Schedule discovered links back onto the frontier at all |
| | `max_depth` | `3` | A target at depth ≥ `max_depth` records its links but does not schedule them. The seed is depth `0`, so `1` crawls the seed plus its direct links |
| | `follow_cross_domain` | `false` | **Stored but not enforced.** Crawling is same-origin either way |

Local datasets have no fetch or link settings, and the Preparation tab renders only the fields
that apply — the field metadata comes from `GET /actor-configs`, resolved for the dataset's
source type.

Notes on what the fields actually do:

- **The keyword filter** matches on the document's title, or on its body when there is no
  title. XML titles are extracted; HTML pages generally have none here, so they are gated on
  their body text. A document passes when the include list is empty *or* one include keyword
  matches, **and** no exclude keyword matches title or body. Exclude wins. Two empty lists
  pass everything.
- **`parser`** offers `auto`, `html`, `xml`, `plain` and `pdf`. **There is no PDF parser**:
  selecting `pdf` silently falls back to content-type selection, and a PDF response is
  rejected at fetch time anyway because `application/pdf` is not a supported content type.
- **`allowed_content_types`** can only narrow. Listing a type the parser registry does not
  support does not make it fetchable. The supported set is `text/html`,
  `application/xhtml+xml`, `text/plain`, `application/xml` and `text/xml`.
- **Fetch limits are not configurable.** Web responses over 10 MiB are rejected, and the
  connect timeout is fixed at 5 seconds; only the read timeout is exposed.

```sh
curl -sS http://localhost:8000/datasets/<dataset-uuid>/prep-config

curl -sS -X PUT http://localhost:8000/datasets/<dataset-uuid>/prep-config \
  -H 'Content-Type: application/json' \
  -d '{"schedule_discovered_links": {"follow_child_links": false}}'
```

`GET` returns the config **fully resolved**: blocks absent from storage are filled with model
defaults, so there is always a complete object to render or diff.

`PUT` **replaces** the whole config. Any block you omit falls back to its defaults rather than
keeping its stored value, so patching one knob over `curl` means reading the config, merging,
and sending the result. (The MCP `update_prep_config` tool does that merge for you.) Unknown
keys are dropped and a value of the wrong type is a `400`. The request returns `409` while a
preparation run is in flight, and otherwise resets the dataset to `not_prepared`.

## Crawl scope

Four rules decide which pages end up in a web corpus.

**1. URLs are normalized before anything is compared.** The result is the source's
`normalized_url` and its dedup key:

| Step | Effect |
| --- | --- |
| Lowercase scheme and host | `HTTPS://Example.COM/a` → `https://example.com/a` |
| Drop the default port | `http://example.com:80/a` → `http://example.com/a` |
| Drop query and fragment | `…/a?utm_source=x#top` → `…/a` |
| Trim a non-root trailing slash | `…/a/` → `…/a`; a bare `/` is kept |
| Default the scheme | A schemeless URL normalizes to `https` |

**2. Sources are deduplicated within the dataset.** Before a source is created, an existing
one with the same key in this dataset (in any status other than `failed_transient`/`failed`)
causes the new one to be dropped. A page linked from thirty others is prepared once, and two
datasets crawling the same site do not interfere.

Turning off `normalize_urls` makes the raw URL the dedup key, so `…/a` and `…/a?ref=nav`
become two sources. Turning off `dedup` removes the gate entirely; on a real site that means
the crawl revisits pages until `max_depth` stops it.

**3. Crawling is always same-origin.** A discovered link whose origin differs from its parent
document's origin is rejected. `follow_cross_domain` is stored and rendered in the form, but
nothing reads it.

**4. Depth is counted from the seed.** The seed is depth `0`; every discovered child is its
parent's depth plus one. A link is scheduled only when `follow_child_links` is on *and* its
parent's depth is below `max_depth`. At the limit, links are still recorded — just not queued.

Discovered links are extracted by the parser from the raw source (with Markdown links in the
canonical text as a fallback), so link discovery never involves a chunker: changing the
chunker cannot change which pages belong to the dataset.

## Inspecting the result

| Question | Where to look |
| --- | --- |
| Did preparation finish? | `preparationStatus` on `GET /datasets/{id}`, or the badge on the Preparation tab |
| How many documents did I get? | `GET /datasets/{id}/corpus` → `documentCount` |
| Why was a source skipped? | `GET /datasets/{id}/source-artifacts`, or the **Preparation results** tab |
| What did the raw input become after parsing? | `GET /datasets/{id}/source-artifacts/{targetId}/content?kind=parsed`, or the **Source artifacts** tab |

```sh
# provenance: status, generation, fingerprint, document count
curl -sS http://localhost:8000/datasets/<dataset-uuid>/corpus

# per-source outcomes and artifact paths, plus the whole-dataset tally
curl -sS 'http://localhost:8000/datasets/<dataset-uuid>/source-artifacts?outcome=failed'

# canonical documents
curl -sS 'http://localhost:8000/datasets/<dataset-uuid>/documents?limit=50&offset=0'
curl -sS 'http://localhost:8000/datasets/<dataset-uuid>/documents/<document-uuid>/content?start=0&end=2000'
```

A prepared dataset reporting `documentCount: 0` is not a failure state — it means every source
was skipped or filtered out, and `source-artifacts` will say which. That is the first thing to
check when a pipeline indexes nothing.

### Preparation results

One row per source, with a whole-dataset tally above it: total sources, then prepared,
filtered out, skipped, failed and in-progress. The counts are computed server-side over the
whole dataset, so they stay true for a corpus of tens of thousands of sources.

| Column | Contents |
| --- | --- |
| File / URL | The source's `original_url`: the raw URL, or the resolved absolute file path |
| Outcome | One of the five below |
| Detail | The recorded error or skip reason |
| Raw artifact | Filesystem path of the stored raw bytes, if any |
| Parsed artifact | Filesystem path of the canonical parsed text, if any |

The outcome is a coarser view than the internal crawl status. A status says where a source
sits in the chain; an outcome answers *did this source make it into the corpus, and if not,
was that by design?*

| Outcome | Means |
| --- | --- |
| `prepared` | It produced a document and is in the corpus. This outranks the status — a crash after the document was written still reads as prepared |
| `filtered_out` | The keyword filter dropped it. Expected, not a problem |
| `skipped` | Most often `skipped_unsupported`: an unsupported content type, or no matching parser |
| `failed` | A permanent failure, or a transient one surfaced after retries |
| `in_progress` | Still moving through the chain |

Paging, the text filter, the outcome filter and the sort all run on the server, so a filter
cannot silently miss matches outside the current page.

### Source artifacts

A reader for what each stage produced. The **Raw / Parsed** toggle switches between the
fetched bytes and the canonical parsed text, and is disabled when a source stored only one of
the two. This is the cheapest way to see what a parser did: raw HTML on one side, the
normalized text the chunkers will index on the other.

The parsed view is byte-for-byte the string the chunkers read and the string evaluation
offsets index into — nothing is re-rendered on the way to the browser. Text is served in
windows of 200 000 characters, with previous/next controls for anything longer.

## Invalidation and re-preparation

A prepared corpus goes stale when the thing that produced it changes.

| Change | Resets to `not_prepared`? | Purges the corpus? |
| --- | --- | --- |
| `PUT /datasets/{id}/prep-config` | yes | no |
| `PUT /datasets/{id}` changing `source_type`, `url` or `paths` | yes | no |
| `PUT /datasets/{id}` changing only `name` | no | no |
| `POST /datasets/{id}/prepare` | — (goes to `preparing`) | **yes, always** |

Invalidation only changes the status: the previous run's documents stay on disk and in the
database until the next preparation. What it does do is stop *new* pipelines from being
launched, so nothing is silently indexed from a corpus that no longer matches its config.
Existing runs are untouched and keep their own provenance.

### Preparing again is destructive

Preparation is not additive. Every run starts by purging the previous one, and that purge is
unconditional rather than a flag: preparation re-derives the whole corpus from its sources,
and leftover sources would make the new run a silent no-op — every seed would dedup against
them, nothing would be enqueued, and the dataset would sit in `preparing` for good.

Scoped strictly to this dataset, the purge removes:

- its Qdrant points;
- its documents and crawl targets, cascading to chunks, fetches, discovered links, per-pipeline
  index state and **relevance judgments**;
- its on-disk `raw/` and `parsed/` trees.

**Pipeline runs themselves survive.** A run records *how* an index was built — its chunker,
its provider snapshot, its collection — and that stays meaningful after its chunks are gone.
So re-preparing a dataset empties every index built from it without destroying your
configuration history; relaunching each pipeline rebuilds them.

> **Relevance judgments are the one thing that cannot be reconstructed.** They cascade away
> with the documents they point at, so `POST /datasets/{id}/prepare` refuses with a `409`
> naming how many would be lost, and only proceeds with `?force=true`. Everything else in the
> purge is machine-derived and reproducible, which is why judgments alone get a gate. The UI
> raises a confirmation dialog and retries with `force=true` when you confirm.

If Qdrant cannot be reached, the reset fails with `503` and **nothing** is deleted — vectors
whose chunk rows were already gone would be unreachable forever.

### Corpus identity

Two fields on the dataset track which corpus is which, and
[evaluation sets](evaluation.md) pin both:

| Field | When it changes | Answers |
| --- | --- | --- |
| `preparationGeneration` | Incremented on every entry into `preparing` | Did the corpus *possibly* change? |
| `corpusFingerprint` | Recomputed when preparation completes | Did it *actually* change? |

The fingerprint is a sha256 over the sorted `document_id:text_hash` pairs of the whole corpus,
so it is sensitive to documents being added, removed or edited and independent of row order.
The **fingerprint is authoritative**: a dataset re-prepared from unchanged sources bumps its
generation but produces the same fingerprint, and a set pinned to it still reads as current
instead of forcing pointless re-annotation.

Note what this does and does not protect. The fingerprint answers *which corpus is this*, not
*do my judgments still exist* — staleness detection protects annotation from drifting text,
while the `force` gate is what protects it from being deleted.

## Troubleshooting

Dataset-level symptoms only; for stack-level problems and pipeline-side failures see
[Troubleshooting ingestion](ingestion.md#troubleshooting-ingestion) and
[Troubleshooting](reference.md#troubleshooting).

| Symptom | Likely cause | Where to look |
| --- | --- | --- |
| Stuck in `preparing` | A preparation worker or `worker-outbox-dispatcher` is down, so downstream stages are committed but never published | [A dataset stays `preparing`](ingestion.md#a-dataset-stays-preparing) |
| `prepared` but no documents | Every source was filtered out or skipped | `GET /datasets/{id}/source-artifacts`, or the Preparation results tab filtered to `skipped` |
| Only the seed was prepared | `follow_child_links` is off, or the seed yielded no in-scope `http(s)` links | The `schedule_discovered_links` block; `GET /datasets/{id}/targets` shows one target |
| A whole domain is missing | Crawling is same-origin, and `follow_cross_domain` is not enforced | [Crawl scope](#crawl-scope) |
| Sources are `skipped_unsupported` | Unsupported content type, or no parser matched | [Unsupported content](ingestion.md#unsupported-content) |
| The crawl ignored a config change | `prepare` takes no body — it runs whatever is **stored**. Over the API, `PUT` the config first | The UI does this for you when you press **Prepare dataset** |
| `409` on prepare | Preparation is already running, or the reset would delete relevance judgments | The response detail names which; retry with `?force=true` only for the latter |
| `409` on launching a pipeline | The dataset is not `prepared` or `prepared_with_errors` | `preparationStatus` on `GET /datasets/{id}` |
| Local files are not picked up | They are not `*.xml`, or the path is not visible inside the containers | `GET /source-files?path=` lists what the server can actually see |

## API reference

The live schema is at <http://localhost:8000/docs>. Request and response bodies are camelCase;
`prep_config` blocks and plugin field keys stay snake_case and round-trip verbatim. There is
no authentication.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/datasets` | List datasets |
| POST | `/datasets` | Create a dataset. Starts at `not_prepared` |
| GET | `/datasets/{id}` | One dataset with its preparation state |
| PUT | `/datasets/{id}` | Replace name and sources. A source change resets to `not_prepared` |
| DELETE | `/datasets/{id}` | Delete the row, its cascades, and its artifact tree |
| GET/PUT | `/datasets/{id}/prep-config` | Read (resolved with defaults) or replace the preparation config |
| POST | `/datasets/{id}/prepare` | Purge the old corpus and start preparation. `409` if already running or if judgments would be lost without `force=true`; `503` if Qdrant or the broker is unreachable |
| GET | `/datasets/{id}/corpus` | Provenance: status, `preparationGeneration`, `corpusFingerprint`, `documentCount` |
| GET | `/datasets/{id}/targets` | Per-source progress |
| GET | `/datasets/{id}/source-artifacts` | Per-source outcomes and artifact paths, plus `outcomeCounts` for the whole dataset. Optional `outcome=` filter |
| GET | `/datasets/{id}/source-artifacts/{targetId}/content` | Raw or parsed text of one source. Requires `kind=raw\|parsed` |
| GET | `/datasets/{id}/documents` | Canonical documents with metadata and text length |
| GET | `/datasets/{id}/documents/{documentId}` | One document's metadata |
| GET | `/datasets/{id}/documents/{documentId}/content` | Canonical text, optionally sliced by `start`/`end` character offsets |
| GET | `/source-files` | List directories and `.xml` files under `path`, relative to the source root |
| GET | `/actor-configs` | Field metadata for every plugin-backed preparation actor |

Every list endpoint takes `limit`, `offset`, `q` (case-insensitive free-text filter) and
`sort`/`dir`; `total` always counts the rows matching `q`. An unknown sort key is a `400`, and
any malformed or unknown dataset id is a `404`. Text endpoints return at most 200 000
characters per response; the document listing caps a page at 100 rows, because reporting each
document's length means reading its text off disk.

## Implementation notes

Details you need only when debugging the preparation workflow itself.

**The unit of work is a crawl target**, not a URL and not a document — one row per source
Embeddorium attempts. A source fetch and a document are attached to it as later stages
succeed, so which rows exist tells you how far a source got:

| Rows present | Means |
| --- | --- |
| Target + fetch + document | The normal outcome |
| Target + fetch, no document | Retrieved, then filtered out, skipped by the parser, or failed after the fetch |
| Target only | Never fetched successfully — an unsupported content type, or a fetch error |

A dataset row holds no source rows of its own: a source becomes a crawl target only when
preparation reaches it, which is why the Preparation results tab is empty until the first run.
For the tables, their relationships and the cascade behaviour, see
[Architecture → Domain model](architecture.md#domain-model-and-persistence).

**Artifacts on disk** are keyed by crawl target, so two sources with similar URLs never
collide:

```text
{DATASETS_DIR}/{dataset_uuid}/
  raw/{crawl_target_id}/content.{xml|html|txt}   # fetched bytes
  parsed/{crawl_target_id}/content.txt           # canonical text
```

`DATASETS_DIR` defaults to `/tmp/datasets`, bind-mounted to `tmp/datasets/` on the host under
Compose. The database stores only the **relative** path, so every container sharing the mount
resolves the same file — which is why the Source artifacts tab shows a stored path and a
resolved path side by side. The corpus is never copied into a pipeline-run directory.

**Both source types run the same actor chain**, with `validate_source` and `fetch_source`
choosing a web or local strategy. Every actor consumes and publishes on its own RabbitMQ
queue and persists to PostgreSQL; discovered links re-enter the chain at `validate_source`,
which is what makes the crawl a loop rather than a straight line.

<img src="assets/dataset_prep_arch.png" alt="Dataset preparation architecture: the Web UI calls the API server over HTTP, which publishes jobs to RabbitMQ; workers run Validate source, Fetch Source, Parse Source and Schedule Discovered Links, with discovered links looping back to Validate source. Fetch Source reads the source websites or files, and every actor persists to Postgres" width="900">

Local datasets do pass through `schedule_discovered_links` even though an XML file rarely
yields HTTP links: that stage is what finalizes a target and pokes the completion tracker, so
skipping it would leave a local dataset preparing forever. The Preparation tab simply omits it
from the form.

Completion is not driven by message order — every time a source finishes, the tracker
re-derives the answer from the database and marks the dataset prepared when nothing is still
active. For queue names, retry policy, transaction boundaries and idempotency, see
[Architecture → Ingestion flow](architecture.md#ingestion-flow).

## Next

- [Ingestion](ingestion.md#pipelines) — index a prepared dataset with one or more pipelines,
  and choose a chunker.
- [Providers](providers.md) — the embedding provider a pipeline needs.
- [Retrieval](retrieval.md) — search the resulting index, and score it against an evaluation
  set annotated on this dataset's documents.
