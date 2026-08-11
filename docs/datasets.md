# Datasets

A **dataset** is the reusable corpus boundary. It owns where content comes from — a web seed
URL or local file paths — and everything about turning that into canonical parsed documents:
validation, fetching, filtering, parsing, and how far discovered links are followed. It owns
nothing about how those documents are indexed.

You create a dataset on the **Datasets** page, prepare it once, and then point as many
[pipelines](ingestion.md#pipelines) at it as you want. The
[Quick start](getting-started.md#2-create-a-dataset) creates one as its second step.

<img src="assets/screenshots/create_dataset.png" alt="The Datasets page: the Configuration tab of a new web dataset, with Name, Source type and URL">

## Why the corpus is separate from the index

The split between a dataset and a pipeline is the design decision everything else follows
from — see [the core idea](index.md#the-core-idea-corpus-and-index-are-separate). A dataset
is prepared **once**; the parsed text it produces is then indexed by any number of pipelines
with different chunkers, providers and settings.

```text
Dataset --prepare--> canonical documents --+-- Pipeline A (chunker X) --> index A
                                           +-- Pipeline B (chunker Y) --> index B
                                           +-- Evaluation set (relevance judgments)
```

Three things fall out of that:

- **Fetching happens once.** Re-chunking a 4 000-page crawl costs no HTTP requests, because
  the raw and parsed artifacts already exist on disk.
- **Comparisons are honest.** Two pipelines over one prepared corpus differ only in what you
  changed; neither can quietly have crawled a different set of pages.
- **Annotation is reusable.** Ground truth is a character span in a *canonical document*, not
  in some pipeline's chunk, so one annotation effort scores every pipeline built from that
  dataset — including ones that do not exist yet.

The boundary is enforced, not conventional. Preparation may fetch and parse but never chunks
or embeds; a pipeline may chunk and embed but can never fetch or parse. Launching a pipeline
against a dataset that is not prepared is refused with a `409`.

## The data model

Four tables. One holds what you configured; the other three are written by preparation, one
row per source it processes.

| Entity | Table | What it holds |
| --- | --- | --- |
| Dataset | `datasets` | Name, source type, the seed URL or path list, `prep_config`, and the preparation lifecycle |
| Crawl target | `crawl_targets` | One source and where it sits in the preparation chain: normalized URL, depth, status, error or skip reason |
| Source fetch | `source_fetches` | What retrieval returned for that target — final URL, HTTP status, content type, content hash, and the path to the raw bytes |
| Document | `documents` | The canonical parsed text of that target: the path to it on disk, its `text_hash`, and which parser produced it |

The **crawl target is the unit of work** — not the URL, not the document. Each stage claims a
target with a compare-and-set on its status, artifacts on disk are keyed by target id, and the
dataset is prepared when no target is still active. Everything else is attached to one:
crawl targets and documents also carry a `dataset_id` so the corpus can be queried and purged
in one scope, while a source fetch has only a `crawl_target_id` (unique — one fetch per
target), because it describes a retrieval rather than corpus content. Links found during
parsing land in `discovered_links` against the document they came from. Deleting a dataset
cascades through all of it.

A dataset row carries no source rows of its own: **a source only becomes a crawl target when
preparation reaches it.** A newly created dataset holds a seed URL or a path list and nothing
else, which is why the Preparation results tab is empty until the first run.

Because the three preparation rows are written at different stages, which ones exist tells you
how far a source got. Target, fetch and document is the normal outcome. A fetch with no
document means the source was retrieved and then filtered out, skipped by the parser, or
failed after the fetch. A bare target never got a successful fetch at all — an unsupported
content type, or a fetch error.

`prep_config` is a JSONB column on the dataset row, read and written through its own endpoint
rather than through the dataset body — see [Preparation config](#preparation-config).

## Web datasets

A web dataset stores exactly one value: the seed URL.

```sh
curl -sS -X POST http://localhost:8000/datasets \
  -H 'Content-Type: application/json' \
  -d '{"name":"example","sourceType":"web","url":"https://example.com"}'
```

If the URL has no `http://` or `https://` scheme the seeder prepends `https://`. Everything
else about the crawl — whether child links are followed and how deep — is
[preparation config](#preparation-config), not part of the dataset's identity.

### URL normalization and dedup

Every URL entering the chain is normalized before it is compared to anything:

| Step | Effect |
| --- | --- |
| Lowercase scheme and host | `HTTPS://Example.COM/a` → `https://example.com/a` |
| Drop the default port | `http://example.com:80/a` → `http://example.com/a` |
| Drop query and fragment | `…/a?utm_source=x#top` → `…/a` |
| Trim a non-root trailing slash | `…/a/` → `…/a`; a bare `/` is kept |
| Default the scheme | A schemeless URL normalizes to `https` |

The result is the target's `normalized_url` and its dedup key. Before creating a target,
`validate_source` looks for an existing target in the **same dataset** with that key in any
status other than `failed_transient`/`failed` — if one exists, the message is dropped. So a
page linked from thirty other pages is prepared once, and two datasets crawling the same site
do not interfere.

Turning off `normalize_urls` makes the raw URL the dedup key, so `…/a` and `…/a?ref=nav`
become two sources. Turning off `dedup` removes the gate entirely; on a real site that means
the crawl revisits pages until `max_depth` stops it.

### Crawl scope

Discovered links are extracted by the parser from the raw source (with Markdown links in the
canonical text as a fallback), stored in `discovered_links`, and only then scheduled — so
link discovery never involves a chunker, and changing the chunker cannot change which pages
belong to the dataset.

A link is only scheduled when `follow_child_links` is on and its parent target's `depth` is
below `max_depth`. The seed is depth `0`; every discovered child is its parent's depth plus
one. At the limit, links are still recorded, just not queued.

Scheduled links then re-enter `validate_source`, where the origin gate rejects any link whose
origin differs from its parent document's origin. **Crawling is therefore always
same-origin.** `follow_cross_domain` is stored in the config and rendered in the form, but
nothing reads it — see [Known limitations](index.md#known-limitations).

## Local datasets

A local dataset stores a list of paths relative to `SOURCE_ROOT` (default `sources`, which
Compose bind-mounts into every worker as `/app/sources`).

```sh
curl -sS -X POST http://localhost:8000/datasets \
  -H 'Content-Type: application/json' \
  -d '{"name":"local-laws","sourceType":"local","paths":["xml.2026.en"]}'
```

At preparation time each path is resolved against the source root and classified:

| Entry | Handling |
| --- | --- |
| An existing directory | Searched **recursively** for `*.xml`; one message per matched file |
| A path with a suffix | Queued directly, even if the file is missing — `validate_source` then rejects it |
| A path with no suffix that is not a directory | Logged and skipped, contributing no sources |

`validate_source` resolves each file to an absolute path, records its identity as
`file://<absolute path>` for dedup, and rejects anything that is not an existing readable
file (`file_not_found`, `file_not_readable`). The file is then read as UTF-8 and recorded
with content type `application/xml` and a synthetic `http_status` of `0`.

**Local ingestion is XML-only.** The directory walk matches `*.xml`, the source browser lists
only directories and `.xml` files, and the local fetch strategy always labels its output as
XML. There is no general-purpose local file ingestion.

The API accepts absolute paths as an administrative escape hatch, but workers can only read
what is visible inside their containers, so a host path outside the mount will not resolve.

## The Datasets page

**Datasets** is a registry on the left and a four-tab workspace on the right. While any
dataset is preparing, the page badge reads `live`, a countdown bar appears at the top, and
everything on screen — the registry, the preparation tally, the results table — refreshes
together every 5 seconds. Nothing polls when nothing is running.

The registry lists each dataset with its name, its source type and a
[preparation badge](#the-preparation-lifecycle), pages 25 at a time, and filters server-side
on name and URL. Preparation state is in the list, not just the detail, because it decides
whether a pipeline can index the dataset at all.

| Tab | What it does |
| --- | --- |
| Configuration | The dataset's identity and sources. The only tab available before one is selected |
| Preparation | The preparation config and the button that runs it |
| Preparation results | One row per source: outcome, detail, and the artifact paths |
| Source artifacts | A reader for the raw and parsed text of each source |

The last three are disabled until a dataset is selected — there is nothing to prepare or
inspect on an unsaved one.

### Configuration: creating a dataset

Press **New dataset**, then fill in three things:

1. **Name.** It is also what the Qdrant collection of any pipeline built from this dataset is
   named after, so pick something you will still recognise in a pipeline dropdown later.
2. **Source type** — Web or Local. The rest of the form switches on this.
3. **URL** (web), or **Files & folders** (local).

For a local dataset the form opens the **source browser**: a server-side listing of the
mounted source tree with breadcrumbs, because a browser cannot hand back real filesystem
paths for a file the user picked. It shows directories and `.xml` files only, checkboxes
accumulate a selection across directories, and every stored entry is a path relative to the
source root — exactly what the seeder resolves back to a real file. Paths that escape the
source root are rejected with a `400`.

Press **Create dataset**. Nothing is fetched yet: creation only records the sources, and the
new dataset starts at `not_prepared`.

> The form is **read-only once the dataset exists** — the UI offers no way to change a saved
> dataset's name, source type, URL or paths. Editing is API-only
> (`PUT /datasets/{id}`); in the UI, delete and recreate. **Delete** is available on this tab
> and asks for confirmation; it removes the dataset row, everything that cascades from it, and
> its on-disk artifact tree.

### Preparation: configuring and running

<img src="assets/screenshots/prepare_dataset.png" alt="The Preparation tab: the status badge above the five-stage preparation chain, with Save config and Prepare dataset at the bottom">

The header carries the current status badge, the last preparation time, and the generation
counter once one run has happened. Underneath is the **preparation chain**: one card per
actor, in execution order, each with its description and its settings. A web dataset shows
five stages, a local one four (link scheduling is not a local concern, though the actor still
runs — see [The actor chain](#the-actor-chain)).

The fields inside those cards are not hardcoded. Every plugin-backed stage reads its fields
from `GET /actor-configs` at page load, resolved for this dataset's source type, so the local
form shows only the knobs a local source actually has: no URL normalization, no TLS or
timeout settings. Only `schedule_discovered_links` declares its fields in the UI, because it
has no plugin registry behind it.

Two buttons, both disabled while a run is in flight:

- **Save config** persists the form and tells you plainly that the prepared corpus is now
  stale.
- **Prepare dataset** (or **Re-prepare dataset**) saves the form *first* and then starts the
  run, so what executes is exactly what is on screen rather than whatever was last saved.

Once the first run has produced sources, a tally appears under the chain: total sources, then
prepared, filtered out, skipped, failed and in-progress. Zero-valued outcomes are omitted —
except `prepared`, since zero prepared sources is the one number you most need to see. The
counts are computed server-side over the whole dataset, so they stay true for a corpus of tens
of thousands of sources. **Open preparation results** jumps to the per-source detail.

If re-preparing would destroy relevance judgments, the server refuses and the UI raises a
confirmation dialog naming how many would be lost. Confirming retries with `force=true`. See
[Invalidation and re-preparation](#invalidation-and-re-preparation).

### Preparation results

One row per source, with the whole-dataset tally above it. Everything that decides which rows
appear — the page, the text filter, the outcome filter and the sort — runs on the server, so
a filter cannot silently miss matches that fall outside the current page.

| Column | Contents |
| --- | --- |
| File / URL | The source's `original_url`: the raw URL, or the resolved absolute file path |
| Outcome | One of the five outcomes below |
| Detail | The recorded error or skip reason; falls back to the humanized crawl status |
| Raw artifact | Filesystem path of the stored raw bytes, if any |
| Parsed artifact | Filesystem path of the canonical parsed text, if any |

The five outcomes are a coarser view than the crawl statuses. A status says where a target sits
in the chain; an outcome answers *did this source make it into the corpus, and if not, was that
by design?*

| Outcome | Derived from | Means |
| --- | --- | --- |
| `prepared` | The target produced a document | It is in the corpus. This outranks the status — a crash after the document was written still reads as prepared |
| `filtered_out` | `skipped` with reason `not_relevant` | The keyword filter dropped it. Expected, not a problem |
| `skipped` | Any other `skipped*` status | Most often `skipped_unsupported`: an unsupported content type or no matching parser |
| `failed` | Any `failed*` status | `failed_permanent`, or `failed_transient` surfaced after retries |
| `in_progress` | Everything else | Still moving through the chain |

The search box matches file, URL, detail and artifact path; the dropdown narrows to one
outcome. The "N sources" badge always counts every source regardless of the outcome filter, so
it does not move as you narrow.

### Source artifacts

The reader. The left panel lists the sources on the current page that actually stored a file;
the right panel shows one artifact's text with its stored (relative, database) path and its
resolved (filesystem) path.

The **Raw / Parsed** toggle switches between the fetched bytes and the canonical parsed text,
and is disabled when a source has only one of the two. This is the cheapest way to see what a
parser did: raw HTML on one side, the normalized text the chunkers will index on the other.

Text is served in windows of 200 000 characters, with previous/next controls for anything
longer, so a multi-megabyte document cannot freeze the tab. The parsed view is byte-for-byte
the string the chunkers read and the string evaluation offsets index into — nothing is
re-rendered or re-normalized on the way to the browser.

## Preparation

Preparation turns configured sources into canonical parsed documents. It creates **no chunks,
no embeddings and no vector collections** — a dataset can be fully prepared before a single
pipeline or provider exists.

```sh
curl -sS -X POST http://localhost:8000/datasets/<dataset-uuid>/prepare
curl -sS http://localhost:8000/datasets/<dataset-uuid>
```

The call is asynchronous: it returns as soon as the seed messages are queued, with the dataset
flipped to `preparing`. Poll `GET /datasets/{id}` (or the corpus endpoint) until it settles.

### The preparation lifecycle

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

Only `prepared` and `prepared_with_errors` are indexable (`INDEXABLE_PREPARATION_STATUSES`).

`failed` is narrower than it looks: it is written only when the `prepare` request itself could
not seed work — an unsupported `source_type` (`400`) or a broker that refused the enqueue
(`503`). Both roll the status back so a transient outage cannot wedge a dataset in `preparing`
forever. A run whose *sources* all fail still ends at `prepared_with_errors`, and a run whose
worker chain stalls stays in `preparing` until something finishes it; see
[Troubleshooting](#troubleshooting).

Completion is not driven by message order. Every time a target finishes, the tracker re-derives
the answer from the database: a dataset is done when no target is still active. It then counts
permanently failed targets to choose between the two prepared states, and stamps
`prepared_at` and a recomputed `corpus_fingerprint`.

### The actor chain

```text
POST /datasets/{id}/prepare
  -> validate_source        normalize, dedup, scope-check, create a queued target
  -> fetch_source           fetch or read, reject unsupported types, store raw bytes
  -> filter_documents       keyword relevance gate
  -> parse_source           canonical document + discovered links
  -> schedule_discovered_links
       -> validate_source            (each in-scope discovered link, back to the frontier)
       -> track_dataset_preparation  (mark the dataset prepared when the frontier drains)
```

Both source types run the same sequence. `validate_source` and `fetch_source` pick a `web` or
`local` strategy from the dataset's source type; everything after that is shared. Local
datasets do pass through `schedule_discovered_links` — an XML file rarely yields HTTP links,
but the stage is what finalizes the target to `processed` and pokes the completion tracker, so
skipping it would leave a local dataset preparing forever. The UI simply omits it from the
form, since it has no local settings.

Crawl target statuses along the way:

```text
queued -> fetching -> fetched -> filtering -> filtered -> parsing -> parsed
       -> scheduling -> processed
```

Each stage claims its target with a compare-and-set on the expected status, so redelivery is a
no-op rather than duplicated work. Every actor declares `max_retries=3`; transient conditions
retry with backoff before becoming terminal. For queue names and transaction boundaries see
[Architecture → Ingestion flow](architecture.md#ingestion-flow).

### Where artifacts land

```text
{DATASETS_DIR}/{dataset_uuid}/
  raw/{crawl_target_id}/content.{xml|html|txt}   # fetched bytes, written by fetch_source
  parsed/{crawl_target_id}/content.txt           # canonical text, written by parse_source
```

`DATASETS_DIR` defaults to `/tmp/datasets`, bind-mounted to `tmp/datasets/` on the host under
Compose. The database stores only the **relative** path, so every container sharing the mount
resolves the same file; resolution tries the dataset root first and falls back to the legacy
pre-split pipeline-run tree, which is why the UI shows a stored path and a resolved path side
by side.

Files are keyed by crawl target, not by URL, so two sources with similar URLs never collide.
The corpus is never copied into a pipeline-run directory — a pipeline run's tree holds only
its own logs.

## Preparation config

Everything about turning sources into documents lives in the dataset's `prep_config`. Read and
replace it with `GET`/`PUT /datasets/{id}/prep-config`. Keys are snake_case, both for the
blocks and for the fields inside them.

| Block | Field | Default | Controls |
| --- | --- | --- | --- |
| `validate_source` | `normalize_urls` | `true` | Normalize a URL before using it as the dedup key. Web only — local paths are always resolved to their absolute form |
| | `dedup` | `true` | Drop a source whose normalized identity already has an active target in this dataset |
| `fetch_source` | `verify_tls` | `true` | Verify TLS certificates. Turning it off opts into insecure TLS in addition to the domain allowlist |
| | `timeout_seconds` | `30` | HTTP read timeout |
| | `allowed_content_types` | `""` | Comma-separated allowlist *narrowing* the parser registry's supported types. Empty means no extra restriction |
| `parse_source` | `parser` | `"auto"` | Force a parser instead of selecting by content type |
| `filter_documents` | `enabled` | `true` | The relevance gate. When off, every document passes regardless of the keyword lists |
| | `keywords` | `""` | Comma-separated **include** list |
| | `exclude_keywords` | `""` | Comma-separated **exclude** list |
| `schedule_discovered_links` | `follow_child_links` | `true` | Schedule discovered links back to the frontier at all |
| | `follow_cross_domain` | `false` | **Stored but not enforced.** Crawling is same-origin regardless |
| | `max_depth` | `3` | A target at depth ≥ `max_depth` records its links but does not schedule them. The seed is depth `0`, so `1` crawls the seed plus its direct links |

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
and sending the result. (The MCP `update_prep_config` tool does that merge for you.) The body
is validated into the typed config before it is stored, so unknown keys are dropped and a
value of the wrong type is a request error rather than a row you discover is broken mid-crawl.
The request returns `409` while a preparation run is in flight.

Notes on what the fields actually do:

- **The keyword filter** matches on the document's title, or on its body when there is no
  title. XML titles are extracted; HTML pages generally have none here, so they are gated on
  their body text. A document passes when the include list is empty *or* one include keyword
  matches, **and** no exclude keyword matches title or body. Exclude wins. Two empty lists
  pass everything.
- **`parser`** offers `auto`, `html`, `xml`, `plain` and `pdf`. There is no PDF parser plugin,
  so selecting `pdf` silently falls back to content-type selection — and a PDF response is
  rejected at fetch time anyway, since `application/pdf` is not a supported content type.
- **`allowed_content_types`** can only narrow. Listing a type the parser registry does not
  support does not make it fetchable. The supported set is `text/html`,
  `application/xhtml+xml`, `text/plain`, `application/xml` and `text/xml`.
- **Fetch limits are not configurable.** Web responses over 10 MiB are rejected, and the
  connect timeout is fixed at 5 seconds; only the read timeout is exposed.

## Invalidation and re-preparation

A prepared corpus goes stale when the thing that produced it changes. Two changes reset a
dataset to `not_prepared`:

| Change | Resets to `not_prepared`? | Purges the corpus? |
| --- | --- | --- |
| `PUT /datasets/{id}/prep-config` | yes | no |
| `PUT /datasets/{id}` changing `source_type`, `url` or `paths` | yes | no |
| `PUT /datasets/{id}` changing only `name` | no | no |
| `POST /datasets/{id}/prepare` | — (goes to `preparing`) | **yes, always** |

Invalidation only changes the status: the documents from the previous run stay on disk and in
the database until the next preparation. What it does do is stop *new* pipelines from being
launched, so nothing is silently indexed from a corpus that no longer matches its config.
Existing runs are untouched and keep their own provenance.

### Preparing again is destructive

Preparation is not additive. Every run starts by purging the previous one, and that purge is
unconditional rather than a flag — partly because preparation re-derives the whole corpus from
its sources, and partly because leftover crawl targets would make the new run a silent no-op:
every seed would dedup against them, nothing would be enqueued, no target would finish, and the
dataset would sit in `preparing` for good.

The purge removes, scoped strictly to this dataset:

- its Qdrant points, deleted first, while the chunk rows that name them still exist;
- its `documents` and `crawl_targets` rows, in one transaction, cascading to
  `document_chunks`, `source_fetches`, `discovered_links`, `pipeline_documents` and
  `relevance_judgments`;
- its on-disk `raw/` and `parsed/` trees.

Pipeline runs themselves survive. A run records *how* an index was built — its chunker, its
provider snapshot, its collection — and that stays meaningful and inspectable after its chunks
are gone. So re-preparing a dataset empties every index built from it without destroying your
configuration history; relaunching each pipeline rebuilds them.

> **Relevance judgments are the one thing that cannot be reconstructed.** They cascade away
> with the documents they point at, so `POST /datasets/{id}/prepare` refuses with a `409`
> naming how many would be lost, and only proceeds with `?force=true`. Everything else in the
> purge is machine-derived and reproducible, which is why judgments alone get a gate.

If Qdrant cannot be reached, the reset fails with `503` and **nothing** is deleted — vectors
whose chunk rows were already gone would be unreachable forever.

### Corpus identity

Two fields track which corpus is which:

| Field | When it changes | Used for |
| --- | --- | --- |
| `preparation_generation` | Incremented on every entry into `preparing` | A cheap marker that the corpus *might* have changed |
| `corpus_fingerprint` | Recomputed when preparation completes | Whether it *actually* did |

The fingerprint is a sha256 over the sorted `document_id:text_hash` pairs of the whole corpus,
so it is sensitive to documents being added, removed or edited, and independent of row order.
`GET /datasets/{id}/corpus` computes it on read rather than returning a cached value.

Evaluation sets pin both, and the **fingerprint is authoritative**: a dataset re-prepared from
unchanged sources bumps its generation but produces the same fingerprint, and a set pinned to
it still reads as current instead of forcing pointless re-annotation. Judgments additionally
store a hash of their quoted span, which catches the nastiest case — offsets that still resolve
but now designate different text.

The fingerprint answers *which corpus is this*, not *do my judgments still exist*. A forced
re-preparation deletes the judgments outright along with the documents they point at, and the
evaluation set — cases and all — survives without them. Staleness detection protects
annotation from drifting text; the `force` gate is what protects it from being deleted.

## Inspecting the prepared corpus

```sh
# provenance: status, generation, fingerprint, document count
curl -sS http://localhost:8000/datasets/<dataset-uuid>/corpus

# per-source progress
curl -sS 'http://localhost:8000/datasets/<dataset-uuid>/targets?limit=50&offset=0'

# per-source outcomes and artifact paths, plus the whole-dataset tally
curl -sS 'http://localhost:8000/datasets/<dataset-uuid>/source-artifacts?outcome=failed'

# canonical documents
curl -sS 'http://localhost:8000/datasets/<dataset-uuid>/documents?limit=50&offset=0'
curl -sS http://localhost:8000/datasets/<dataset-uuid>/documents/<document-uuid>
curl -sS 'http://localhost:8000/datasets/<dataset-uuid>/documents/<document-uuid>/content?start=0&end=2000'
```

A prepared dataset reporting `documentCount: 0` is not a failure state — it means every source
was skipped or filtered out, and `source-artifacts` will say which. That is the first thing to
check when a pipeline indexes nothing.

The document listing reports each document's `length` in characters, which requires reading its
text off disk, so that endpoint caps a page at 100 rows rather than the usual 200.

## Troubleshooting

Dataset-level symptoms only; for stack-level problems and pipeline-side failures see
[Troubleshooting ingestion](ingestion.md#troubleshooting-ingestion) and
[Troubleshooting](reference.md#troubleshooting).

| Symptom | Likely cause | Where to look |
| --- | --- | --- |
| Stuck in `preparing` | A preparation worker or `worker-outbox-dispatcher` is down, so downstream stages are committed but never published | [A dataset stays `preparing`](ingestion.md#a-dataset-stays-preparing) |
| `prepared` but no documents | Every source was filtered out or skipped | `GET /datasets/{id}/source-artifacts`, or the Preparation results tab filtered to `skipped` |
| Only the seed was prepared | `follow_child_links` is off, or the seed yielded no in-scope `http(s)` links | The `schedule_discovered_links` block; `GET /datasets/{id}/targets` shows one target |
| A whole domain is missing | The origin gate: crawling is same-origin, and `follow_cross_domain` is not enforced | [Crawl scope](#crawl-scope) |
| Sources are `skipped_unsupported` | Unsupported content type, or no parser matched | [Unsupported content](ingestion.md#unsupported-content) |
| The crawl ignored a config change | `prepare` takes no body — it runs whatever is **stored**. Over the API, `PUT` the config first | The UI does this for you when you press **Prepare dataset** |
| `409` on prepare | Preparation is already running, or the reset would delete relevance judgments | The response detail names which; retry with `?force=true` only for the latter |
| `409` on launching a pipeline | The dataset is not `prepared` or `prepared_with_errors` | `preparationStatus` on `GET /datasets/{id}` |
| Local files are not picked up | They are not `*.xml`, or the path is not visible inside the containers | `GET /source-files?path=` lists what the server can actually see |

## API reference

Every list endpoint takes `limit`, `offset`, `q` (case-insensitive free-text filter) and
`sort`/`dir`; `total` always counts the rows matching `q`. An unknown sort key is a `400`. Any
malformed or unknown dataset id is a `404`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/datasets` | List datasets. Sort on `name`, `sourceType`, `preparationStatus`, `preparedAt`, `createdAt` (default `createdAt` desc) |
| POST | `/datasets` | Create a dataset. Starts at `not_prepared` |
| GET | `/datasets/{id}` | Fetch one dataset with its preparation state |
| PUT | `/datasets/{id}` | Replace name and sources. A source change resets to `not_prepared` |
| DELETE | `/datasets/{id}` | Delete the row, its cascades, and its artifact tree. Returns `{"status":"deleted"}` |
| GET | `/datasets/{id}/prep-config` | The preparation config, fully resolved with defaults |
| PUT | `/datasets/{id}/prep-config` | Replace it. Resets to `not_prepared`; `409` while preparing |
| POST | `/datasets/{id}/prepare` | Purge the old corpus and start preparation. `409` if already running or if judgments would be lost without `force=true`; `503` if Qdrant or the broker is unreachable |
| GET | `/datasets/{id}/targets` | Per-source progress. Sort on `url`, `status`, `outcome`, `detail`, `depth`, `createdAt`, `processedAt` (default `createdAt` asc) |
| GET | `/datasets/{id}/source-artifacts` | Per-source outcomes and artifact paths, plus `outcomeCounts` for the whole filtered dataset. Optional `outcome=` filter; default page 100 |
| GET | `/datasets/{id}/source-artifacts/{targetId}/content` | Raw or parsed text of one source. Requires `kind=raw\|parsed`; optional `start`/`end`, capped at 200 000 characters per response |
| GET | `/datasets/{id}/corpus` | Provenance: status, `preparationGeneration`, `corpusFingerprint`, `documentCount` |
| GET | `/datasets/{id}/documents` | Canonical documents with metadata and text length. Page capped at 100 |
| GET | `/datasets/{id}/documents/{documentId}` | One document's metadata |
| GET | `/datasets/{id}/documents/{documentId}/content` | Canonical text, optionally sliced by `start`/`end` character offsets |
| GET | `/source-files` | List directories and `.xml` files under `path`, relative to the source root |
| GET | `/actor-configs` | Field metadata for every plugin-backed preparation actor |

Request and response bodies are camelCase; `prep_config` blocks and plugin field keys stay
snake_case and round-trip verbatim. There is no authentication. The live schema is at
<http://localhost:8000/docs>.

### Create, configure, prepare

```sh
DATASET=$(curl -sS -X POST http://localhost:8000/datasets \
  -H 'Content-Type: application/json' \
  -d '{"name":"example","sourceType":"web","url":"https://example.com"}' \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')

curl -sS -X PUT "http://localhost:8000/datasets/$DATASET/prep-config" \
  -H 'Content-Type: application/json' \
  -d '{
    "fetch_source": {"timeout_seconds": 60},
    "schedule_discovered_links": {"follow_child_links": true, "max_depth": 1}
  }'

curl -sS -X POST "http://localhost:8000/datasets/$DATASET/prepare"
curl -sS "http://localhost:8000/datasets/$DATASET/corpus"
```

The whole lifecycle is also available to an agent — see
[MCP server → Datasets](mcp-server.md#datasets--toolsdatasetspy).

## Next

- [Ingestion](ingestion.md#pipelines) — index a prepared dataset with one or more pipelines,
  and choose a chunker.
- [Providers](providers.md) — the embedding provider a pipeline needs.
- [Retrieval](retrieval.md) — search the resulting index, and score it against an evaluation
  set annotated on this dataset's documents.
