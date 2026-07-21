# Retrieval

Embeddorium retrieves chunks with dense vector search, BM25 keyword search, or hybrid fusion
with optional cross-encoder reranking — then lets you compare and score the results. For the
request/response internals, see [Retrieval flow](architecture.md#retrieval-flow).

## Running a search

`POST /search` takes one strategy and one or more query texts. Every strategy is scoped to a
**pipeline run**, which fixes the collection, the embedding provider snapshot, and the ID used
to filter results — so the query is always embedded with exactly the model the index was
built with.

```sh
curl -sS -X POST http://localhost:8000/search \
  -H 'Content-Type: application/json' \
  -d '{
    "configuration": { "runId": "<run-uuid>", "searchMethod": "semantic", "topK": 10 },
    "source": { "inputs": [{"id":"q1","text":"your query"}] }
  }'
```

`configuration` fields:

| Field | Required | Meaning |
| --- | --- | --- |
| `runId` | yes | The pipeline run to search |
| `searchMethod` | no | `semantic` (default), `keyword`, or `hybrid`. `embedding` is a legacy alias for `semantic` |
| `topK` | no | Positive integer; defaults to `10` |
| `useReranking` | no | Hybrid only; see [Reranking](#reranking) |
| `rerankerProviderId` | with reranking | A `cross-encoder` provider ID |
| `rerankerTopK` | with reranking | Positive integer, no default |

Each item in `source.inputs` needs `id` and `text`, and optionally carries query identity:

| Field | Effect |
| --- | --- |
| `queryId` | Execute an existing saved [search query](#search-queries), so executions line up by identity |
| `saveQuery` | Create (or reuse) a saved query for this text inline |
| `queryLabel` | Label used when `saveQuery` creates one |

With none of these, the search is ad hoc: the text is still recorded as an unsaved query row
so history works, without cluttering the saved-query picker.

The response is `{"status":"success","results":[...]}`. Hits carry query ID and text, score,
chunk and document IDs, chunk index and text, dataset name, source URL, and chunk metadata.
One `searches` row is written per query input, with results in ranked order — so a hit's list
index is its rank. This write is best-effort and never fails a search.

## Semantic (dense vector) search

The server builds an embedding client from the run's provider snapshot, embeds the query with
L2 normalization, and asks the run's Qdrant collection for the nearest points filtered by
`pipeline_run_id`. The collection's configured distance controls ranking, and the returned
score is the Qdrant similarity score — **higher is better**.

In the UI: **Search → Select pipeline results**, choose the run, set method **Semantic
(vector)**, enter a query, choose Top K, submit.

Semantic search requires the run's embedding provider to still be reachable from the API
container. Do not judge relevance on a mock-backed run — mock query and chunk vectors are
random.

## Keyword (BM25) search

PostgreSQL ranks `document_chunks.text` with the `pg_textsearch` `<@>` operator, scoped to the
selected pipeline. Keyword search never calls the embedding provider or Qdrant.

```sh
curl -sS -X POST http://localhost:8000/search \
  -H 'Content-Type: application/json' \
  -d '{
    "configuration": { "runId": "<run-uuid>", "searchMethod": "keyword", "topK": 10 },
    "source": { "inputs": [{"id":"q1","text":"exact product or legal term"}] }
  }'
```

The raw operator score is **negated**: a lower, more-negative score is a better match. This is
the opposite convention from Qdrant, RRF, and rerankers.

If the migration that creates the BM25 extension and index failed, this path cannot run;
re-run `scripts/migrate.sh` and inspect its output and the `postgres` logs.

## Hybrid search and RRF

Hybrid runs the dense and BM25 paths at the same `topK` depth and combines their chunk
*rankings* — not their raw scores — with Reciprocal Rank Fusion:

```text
score(chunk) = sum over lists of 1 / (RRF_K + one_based_rank),   RRF_K = 60
```

The fused list is sorted by descending RRF score, with chunk ID as a deterministic tie-break,
and cut to `topK`.

```sh
curl -sS -X POST http://localhost:8000/search \
  -H 'Content-Type: application/json' \
  -d '{
    "configuration": { "runId": "<run-uuid>", "searchMethod": "hybrid", "topK": 20 },
    "source": { "inputs": [{"id":"q1","text":"your query"}] }
  }'
```

`topK` is both the per-half candidate depth and the final limit. There are no separate
dense/sparse depths, and `RRF_K` is fixed rather than user-tunable.

## Reranking

An optional second stage, available **only** for hybrid search. A saved `cross-encoder`
provider scores each `(query, chunk text)` pair from the fused pool, replaces the score, sorts
descending, and keeps `rerankerTopK`.

The backend expects an HTTP service with a Jina/Cohere-style rerank contract: the request
carries `model`, `query`, and `documents`; each result carries `index` and either
`relevance_score` or `score`.

### 1. Create a cross-encoder provider

The built-in `cross-encoder` capability is registered under the `ollama` provider type,
although the URL may point at vLLM, Infinity, TEI, or any compatible rerank server.

```sh
curl -sS -X POST http://localhost:8000/providers \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "local-reranker",
    "providerType": "ollama",
    "modelType": "cross-encoder",
    "config": {
      "url": "http://host.docker.internal",
      "port": 8001,
      "model_name": "<served-model-name>",
      "rerank_path": "v1/rerank"
    }
  }'
```

Defaults are `model_name` `qllama/bge-reranker-v2-m3:latest` and `rerank_path` `v1/rerank`;
use `rerank` instead when that is the route your server exposes.

### 2. Enable it

```sh
curl -sS -X POST http://localhost:8000/search \
  -H 'Content-Type: application/json' \
  -d '{
    "configuration": {
      "runId": "<run-uuid>",
      "searchMethod": "hybrid",
      "topK": 30,
      "useReranking": true,
      "rerankerProviderId": "<cross-encoder-provider-uuid>",
      "rerankerTopK": 5
    },
    "source": { "inputs": [{"id":"q1","text":"your query"}] }
  }'
```

The provider ID and a positive `rerankerTopK` are both required. An unknown ID or a
non-cross-encoder provider returns HTTP 400. A runtime rerank failure is logged and degrades to
the original hybrid order, capped to `rerankerTopK`.

Unlike ingestion, reranking is **not** part of a run snapshot: it is selected per search.

## Comparing scores across strategies

Scores from different strategies do not share a scale. A BM25 raw score, a Qdrant similarity
score, an RRF score, and a reranker score are not comparable in magnitude, and BM25 is
lower-is-better while the others are higher-is-better.

**Compare rankings, not score values.**

## Search queries

A **search query** is an information need — stable, reusable, and editable. A **search
execution** is one run of that query against one pipeline with one configuration, plus the
results it returned; it is immutable history.

Separating them means the same question can be tracked across pipelines by *identity* rather
than by string equality, and used both interactively and as evaluation ground truth.

```sh
curl -sS 'http://localhost:8000/search-queries?savedOnly=true'
curl -sS -X POST http://localhost:8000/search-queries \
  -H 'Content-Type: application/json' -d '{"text":"what is the refund window?"}'
```

Creating a saved query reuses an existing saved one with identical text rather than
duplicating it.

Every execution stores an immutable `query_text` snapshot of what actually ran, so:

- **Editing** a query never rewrites history or completed evaluation runs.
- **Deleting** a query used only by search history sets `query_id` to `NULL`; the execution
  stays fully inspectable via its snapshot.
- **Deleting** a query referenced by an evaluation case is refused — a case without its query
  cannot be run or understood.

## Comparing searches

The **Compare** tab of the Search page (`/?tab=compare`) compares searches that were already
executed and persisted. It does not run retrieval and computes no metrics — it is inspection
and comparison. For scoring, use [retrieval evaluation](#retrieval-evaluation).

Run each configuration from the **Search** tab first — for example semantic, keyword, hybrid,
and hybrid with reranking on the same query. The **History** tab lists every saved launch;
opening one shows its stored results, and **Compare** queues it into the Compare tab.

### Selection rules

- Selected searches must report the same dataset name.
- By default they must also share the same query text. The first selection is the anchor.
- **Allow different inputs** relaxes the query-text rule while keeping the dataset-name rule.

### Views

| View | Shows |
| --- | --- |
| By chunk | Merges identical `chunkId` values and shows where each selected search ranked that chunk. Falls back to document ID plus chunk index when `chunkId` is missing |
| By document | Groups the combined chunk rows by source URL or document ID |
| By rank | Places the result at each stored position from every selected search side by side |

### History API

```sh
curl -sS http://localhost:8000/searches
curl -sS http://localhost:8000/searches/<search-uuid>
```

The list endpoint omits hits; the detail endpoint returns the stored ordered results.

## Retrieval evaluation

Evaluation answers one question: **when a user asks something, does this pipeline put the
right passages in front of them, and how early?**

It evaluates retrieval only. Factuality, faithfulness, and answer-similarity scoring are
deliberately out of scope: they require an LLM in the loop, add their own scoring error, and
confound "the retriever missed it" with "the generator ignored it".

```text
Prepared Dataset
└── Evaluation Set                       (pinned to the dataset's corpus identity)
    ├── Evaluation Cases                 (one Search Query each)
    │   └── Relevance Judgments          (graded spans in canonical documents)
    └── Evaluation Runs                  (execute every case against one or more pipelines)
```

### Why ground truth points at dataset passages

A **relevance judgment** is a character span in a *canonical parsed dataset document* with a
grade — deliberately not a chunk reference:

1. **Chunks do not exist yet.** Annotation happens on the prepared corpus, before any chunker
   has run.
2. **Chunk boundaries are what you are measuring.** Per-chunk ground truth could not compare a
   500-character chunker against a 4000-character one.
3. **Annotation is expensive.** Ground truth annotated once against the corpus scores every
   pipeline you ever build from it.

### 1. Create an evaluation set

**Evaluation → New evaluation set**: name it and pick a **prepared** dataset. The set pins
that dataset's corpus identity as of now. The dataset is chosen once — the annotation
workspace never asks again.

You do not need a pipeline yet. You will need at least one completed pipeline to run an
evaluation.

### 2. Add search queries

In the set's left pane, type a new query or reuse one from the shared library. Either way you
get a first-class search query, usable in interactive search and search comparison too.

### 3. Mark relevant passages

With a query selected:

1. Find a document in the middle pane. The filter searches the whole corpus, not just the
   loaded page.
2. Click to open the canonical parsed text.
3. **Select the relevant text with the mouse.**
4. Choose a grade: *Highly relevant* (3), *Relevant* (2), or *Partially relevant* (1).

Mark several passages per query, across several documents. If the corpus genuinely has no
answer, use **Mark 'no answer in dataset'** — treated differently from "not annotated yet",
because scoring the two the same way would reward a pipeline for retrieving nothing.

Offsets are computed from your selection; you never type them. The viewer renders canonical
text in a `<pre>` with no Markdown rendering or whitespace collapsing, so a DOM selection
offset equals a canonical character offset. The server then **re-reads the quote from the
canonical document** and rejects a mismatch, so a viewer-side offset bug fails loudly at
annotation time instead of silently corrupting the benchmark.

Optionally, under **Suggest passages from existing pipelines**, let pipelines propose
candidate spans. This is only an annotation aid: what gets stored is a canonical dataset span,
identical to manual selection, and the suggesting pipeline is not recorded on the set.

### 4. Run the evaluation

Click **Run evaluation** and choose:

- **Pipelines** — only pipelines built from this set's dataset are listed. Comparing across
  corpora is meaningless: the ground-truth offsets index documents a foreign pipeline never
  saw.
- **Retrieval method** and **Top K** — passed straight through to the normal search path.
- **Match threshold** — how much of an expected passage a retrieved chunk must cover to count
  as a hit.

If any judgment is stale, the run is blocked until you review it. A failing query is recorded
with its error and counted rather than abandoning the run. Each run snapshots the selected
pipelines, retrieval method, top-K, fusion and reranking config, the matching policy, and the
corpus fingerprint.

### How chunk-to-passage matching works

A retrieved chunk is potentially relevant when it is **in the same document** and its canonical
offsets **overlap** a judgment's, per the configured policy
(`backend/server/evaluation/matching.py`). It is deliberately not matched by text equality
(chunk text legitimately differs from the judged quote) or by chunk ID (there is none).

| Mode | Rule |
| --- | --- |
| `coverage` (default) | At least `min_coverage` of the judgment's characters fall inside the chunk. Default `0.5` |
| `any_overlap` | Any non-empty intersection. For diagnosis, never a headline metric |
| `containment` | The chunk fully contains the expected passage. Strictest |

Coverage is measured against the **expected passage**, not the chunk. A 4000-character chunk
fully containing the 100-character answer covers 2.5% of itself but 100% of what was needed —
a perfect hit. Measuring against the chunk would punish large chunks for being large. A
one-character boundary intersection is not a hit, because counting it would inflate every
metric.

Every retrieved result stores its explanation: whether it matched, which judgment, the overlap
and coverage, and the grade used. Metrics that count passages deduplicate matched judgments.

### Metrics

Computed at K = 1, 3, 5, 10, purely from the saved judgments and the ranked results.

| Metric | What it tells you |
| --- | --- |
| **Hit Rate@K** | Did at least one expected passage appear in the top K? Aggregated as the fraction of cases with a hit |
| **Recall@K** | What fraction of *distinct* expected passages were found? Gives partial credit |
| **MRR@K** | Reciprocal rank of the first relevant result — how far the user must read |
| **nDCG@K** | Graded ranking quality, gain `2^grade - 1` (1/3/7), normalized by the ideal ordering |
| **Passage Coverage@K** | How much of the annotated ground-truth *text* the retrieved chunks covered. Catches a perfect Hit Rate where every chunk clips the relevant section in half |

Latency, rerank latency, result count, and failed-query count are reported **beside** these,
never blended in. A fast pipeline that retrieves the wrong passages is not a good pipeline.

**Precision@K** is computed and shown per query but is not a headline metric: it divides by
*all* retrieved results, assuming every unjudged result is irrelevant. Annotation here is not
exhaustive, so that would report a pipeline as worse than it is. Hit Rate, Recall, MRR, and
nDCG only ever divide by things the user did judge.

### Reading the results

Aggregate cards show Hit Rate, Recall, MRR, nDCG, and Passage Coverage per pipeline. The
comparison table has one row per query and one column per pipeline; filter to `failed` or
`low-recall`, then click a cell to drill into the retrieved results.

| Symptom | Reading |
| --- | --- |
| Hit at rank 1 | Working well |
| Hit at rank 8 | Ranking problem — consider reranking |
| Right document, no overlap with any expected passage | Retrieved the right file, wrong section |
| Hit but low Passage Coverage | Chunking split the relevant passage badly |
| Hybrid worse than semantic | Fusion or reranking is hurting ordering |

### Stale annotations

Judgments are offsets into canonical documents. If a dataset is prepared again and its text
changes, those offsets could silently designate *different text* — confident, wrong benchmark
numbers, the worst outcome for an evaluation tool because nothing looks suspicious.

Detection works at two levels:

- **Corpus fingerprint** (coarse) — a sha256 over the sorted `document_id:text_hash` pairs,
  pinned on the set at creation. The dataset's `preparation_generation` counter bumps whenever
  preparation starts, but the *fingerprint* is authoritative: a re-preparation producing
  byte-identical text leaves the set **current**, so unchanged corpora never force pointless
  re-annotation.
- **Per-judgment quote hash** (fine) — each judgment stores its exact selected text and hash.
  Re-slicing at the stored offsets and re-hashing localizes exactly which judgments broke, and
  catches the dangerous case the fingerprint cannot pinpoint: offsets that still resolve but
  now cover different text.

| Event | Result |
| --- | --- |
| Document deleted | Its judgments are reported stale |
| Re-prepared, text changed | Set marked **stale**; affected judgments listed with what the offsets now resolve to |
| Re-prepared, text identical | Set stays **current**; no action needed |
| Any judgment stale | Evaluation runs are **blocked** until reviewed |
| Query text edited | Historical executions and completed runs unchanged |
| Pipeline rebuilt or deleted | The set is untouched; completed runs keep the pipeline's name for provenance |

Review the affected passages — delete and re-mark them — then explicitly re-pin the set to the
current corpus. Re-pinning is never automatic: if it were, stale ground truth would quietly
become authoritative again, which is exactly the failure this mechanism exists to prevent.
