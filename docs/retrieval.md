# Retrieval

Embeddorium runs retrieval as an explicit pipeline:
**retrieval → fusion → optional reranking → output**. Retrieval can be dense vector search,
BM25 keyword search, or both; hybrid search can use one of four fusion algorithms. Each stage
has its own candidate or result limit.

For the service-level implementation, see
[Retrieval flow](architecture.md#retrieval-flow). For background, see
[semantic search](https://en.wikipedia.org/wiki/Semantic_search),
[vector databases](https://en.wikipedia.org/wiki/Vector_database), and
[information retrieval](https://en.wikipedia.org/wiki/Information_retrieval).

## Search pipeline

The **Search** tab exposes the same stages the backend executes:

1. **Retrieval** selects `vector`, `keyword`, or `hybrid` and sets an independent candidate
   limit for each active retriever.
2. **Fusion** appears only for hybrid retrieval. It combines and deduplicates the vector and
   keyword rankings, then caps the pool passed downstream.
3. **Reranking** is optional after any retrieval mode. A cross-encoder re-scores the active
   candidate pool.
4. **Output** sets the final number of results, whether reranking is enabled or not.

The selected pipeline run fixes the dataset, Qdrant collection, embedding provider and model,
vector dimension, and similarity metric. Search-time controls change retrieval behavior; they
do not change how the run was indexed.

Suggested scheme: a left-to-right flowchart starting with **query + selected pipeline run**.
Retrieval branches into **Vector / Qdrant** and **Keyword / PostgreSQL BM25**. In hybrid mode
the branches converge into a **Fusion** box; in single-retriever modes they bypass it. All
paths then pass through a dashed, optional **Cross-encoder reranker** box and end at
**Final results**. Label the edges with vector candidates, keyword candidates, fusion pool,
and final results. Add a side branch from every executed stage to a **stage snapshot /
Search Lab history** box.

{{SCHEME_NEEDED}}

### Candidate and result limits

The limits are upper bounds, not promises that the corpus contains that many unique matches.
The fresh UI starts with vector retrieval at 50 candidates and 10 final results. Its hybrid
controls are prefilled with 50 vector candidates, 50 keyword candidates, an RRF pool of 30,
and rank constant 60.

| UI control | Wire field | Meaning |
| --- | --- | --- |
| Vector candidates | `retrieval.vector.candidateLimit` | Dense hits fetched before fusion or reranking |
| Keyword candidates | `retrieval.keyword.candidateLimit` | BM25 hits fetched before fusion or reranking |
| Fusion candidate pool size | `fusion.candidateLimit` | Maximum deduplicated hybrid candidates passed to reranking or output |
| Final results | `output.resultLimit` | Maximum results returned by the whole search |

For hybrid search, the fusion pool cannot exceed the sum of the two retriever limits. Final
results cannot exceed the candidates entering the final stage. Fewer results are returned
safely when retrieval produces fewer hits or both retrievers return the same chunks.

Without reranking, the active retrieval or fusion ranking is truncated directly to
`output.resultLimit`. With reranking, the whole active pool is scored and the reranker keeps
`output.resultLimit`.

## Running a search

`POST /search` takes a staged configuration and one or more query texts. This hybrid example
asks each retriever for a different number of candidates, fuses them with RRF, and returns ten
results without reranking:

```sh
curl -sS -X POST http://localhost:8000/search \
  -H 'Content-Type: application/json' \
  -d '{
    "configuration": {
      "runId": "<run-uuid>",
      "saveResults": true,
      "retrieval": {
        "mode": "hybrid",
        "vector": { "candidateLimit": 50 },
        "keyword": { "candidateLimit": 30 }
      },
      "fusion": {
        "strategy": "rrf",
        "candidateLimit": 40,
        "parameters": { "rankConstant": 60 }
      },
      "output": { "resultLimit": 10 }
    },
    "source": { "inputs": [{"id":"q1","text":"your query"}] }
  }'
```

`configuration` fields:

| Field | Required | Meaning |
| --- | --- | --- |
| `runId` | yes | The pipeline run to search |
| `saveResults` | no | Save final results, configuration, and stage snapshots to Search Lab history; defaults to `true` |
| `retrieval.mode` | no | `vector` (default), `keyword`, or `hybrid` |
| `retrieval.vector.candidateLimit` | no | Positive integer; defaults to `10` at the API model layer when vector retrieval is active |
| `retrieval.keyword.candidateLimit` | no | Positive integer; defaults to `10` at the API model layer when keyword retrieval is active |
| `fusion.strategy` | no | In hybrid mode: `rrf` (default), `dbsf`, `weighted`, or `union` |
| `fusion.candidateLimit` | no | In hybrid mode: positive integer; maximum fused candidates passed downstream; defaults to `10` |
| `fusion.parameters` | no | Strategy-dependent RRF rank constant or weighted-fusion weights and normalization |
| `reranking.enabled` | no | Enable cross-encoder reranking after any retrieval mode |
| `reranking.providerId` | with reranking | ID of a current `cross-encoder` provider |
| `output.resultLimit` | no | Positive integer; final result count, default `10` |

Each item in `source.inputs` needs `id` and `text`, and optionally carries query identity:

| Field | Effect |
| --- | --- |
| `queryId` | Execute an existing saved [search query](#search-queries), so executions line up by identity |
| `saveQuery` | Create (or reuse) a saved query for this text inline |
| `queryLabel` | Label used when `saveQuery` creates one |

With none of these, a persisted search is recorded as an unsaved query so history works
without cluttering the saved-query picker. If `saveResults` is `false`, no search execution
or query row is written.

The response contains `results` plus `stages`, keyed by input ID. A stage snapshot records
the active per-retriever rankings, hybrid fusion results, reranked results when enabled, final
results, per-stage latency, and candidate counts. Inactive stages are omitted. Hits carry
query ID and text, score, chunk and document IDs, chunk index and text, dataset name, source
URL, and chunk metadata.

When `saveResults` is enabled, one `searches` row is written per query input. Results remain
in ranked order, so a hit's list index is its rank. Persistence is best-effort and never fails
an otherwise successful search.

### Legacy flat configuration

The backend still accepts the old flat fields for saved clients and UI state. New integrations
should use the staged shape because it makes every limit unambiguous.

| Legacy input | Effective staged configuration |
| --- | --- |
| `searchMethod: semantic` or `embedding`, `topK: N` | Vector candidates `N`, final results `N` |
| `searchMethod: keyword`, `topK: N` | Keyword candidates `N`, final results `N` |
| `searchMethod: hybrid`, `topK: N` | Vector candidates `N`, keyword candidates `N`, RRF pool `N`, final results `N` |
| Hybrid plus `useReranking`, `rerankerProviderId`, `rerankerTopK: M` | Same hybrid pool; reranking enabled; final results `M` |

Legacy `topK` defaults to `10`. Legacy hybrid always maps to RRF with rank constant `60`.
Legacy reranking remains hybrid-only; the staged configuration is required to rerank vector-
or keyword-only retrieval.

## Retrieval methods

### Vector (semantic) search

The server builds an embedding client from the run's provider snapshot, embeds the query with
L2 normalization, and asks the run's Qdrant collection for the nearest points filtered by
`pipeline_run_id`. The collection's configured distance controls ranking, and the returned
score is the Qdrant similarity score — **higher is better**.

Use vector search when conceptual similarity matters more than literal term overlap. It can
find paraphrases and related wording, but its quality depends on the embedding model and the
corpus. See [semantic search](https://en.wikipedia.org/wiki/Semantic_search),
[word embeddings](https://en.wikipedia.org/wiki/Word_embedding), and
[nearest-neighbor search](https://en.wikipedia.org/wiki/Nearest_neighbor_search).

`retrieval.vector.candidateLimit` controls the dense candidate depth. The list can be
truncated directly, or passed to the optional reranker.

Semantic search requires the run's embedding provider to still be reachable from the API
container. Do not judge relevance on a mock-backed run — mock query and chunk vectors are
random.

### Keyword (BM25) search

PostgreSQL ranks `document_chunks.text` with the `pg_textsearch` `<@>` operator, scoped to the
selected pipeline. Keyword search never calls the embedding provider or Qdrant. It is useful
for exact names, identifiers, quoted phrases, and domain terms that an embedding model may
blur. See [Okapi BM25](https://en.wikipedia.org/wiki/Okapi_BM25) and the
[bag-of-words model](https://en.wikipedia.org/wiki/Bag-of-words_model).

`retrieval.keyword.candidateLimit` controls the BM25 candidate depth. The ranking can be
truncated directly, or passed to the optional reranker.

The raw operator score is **negated**: a lower, more-negative score is a better match. This is
the opposite convention from Qdrant, fusion outputs, and rerankers. The hybrid boundary flips
the sign before score-based fusion so every fusion algorithm receives a higher-is-better
signal.

If the migration that creates the BM25 extension and index failed, this path cannot run;
re-run `scripts/migrate.sh` and inspect its output and the `postgres` logs.

### Hybrid search

Hybrid search runs vector and keyword retrieval independently, each at its own candidate
depth. A selected [fusion algorithm](#fusion-algorithms) deduplicates the combined candidates,
orders them, and caps the fused pool before optional reranking or final output.

Use hybrid search when both semantic recall and literal precision matter. A chunk returned by
both retrievers appears once in the fused pool, but both signals can affect its fused score.

```json
{
  "retrieval": {
    "mode": "hybrid",
    "vector": { "candidateLimit": 60 },
    "keyword": { "candidateLimit": 40 }
  },
  "fusion": {
    "strategy": "weighted",
    "candidateLimit": 50,
    "parameters": {
      "vectorWeight": 0.7,
      "keywordWeight": 0.3,
      "normalization": "minmax"
    }
  },
  "output": { "resultLimit": 10 }
}
```

The two retrieval calls currently execute one after the other. Their hydrated rankings are
also recorded separately in the stage snapshot, which makes it possible to inspect what
fusion promoted or demoted.

## Fusion algorithms

Fusion is active only in hybrid mode. Vector similarity is already higher-is-better; the
backend negates the stored BM25 score before fusion so both ranked inputs use the same
orientation. Fusion scores replace the retriever score in the fused result and are meaningful
only within that fused list.

### Reciprocal Rank Fusion (RRF)

[Reciprocal Rank Fusion](https://doi.org/10.1145/1571941.1572114) combines positions and
ignores raw retriever scores:

```text
RRF(chunk) = sum over lists containing the chunk of
             1 / (rankConstant + one_based_rank)
```

`rankConstant` defaults to `60` and is configurable with
`fusion.parameters.rankConstant`. Larger values flatten the difference between early and
later ranks. A chunk appearing in both rankings receives a contribution from both. Results
sort by descending score, with chunk ID as a deterministic tie-break.

RRF is the robust default when dense and BM25 score scales are incomparable or unstable. The
tradeoff is that a retriever's confidence gap between its first and second result is discarded.
It is a form of [rank aggregation](https://en.wikipedia.org/wiki/Rank_aggregation).

### Distribution-Based Score Fusion (DBSF)

DBSF preserves score-distribution shape. It independently converts each retriever's candidate
scores to [z-scores](https://en.wikipedia.org/wiki/Standard_score), then sums the available
standardized scores for each chunk:

```text
z = (score - retriever_mean) / retriever_standard_deviation
DBSF(chunk) = z_vector(chunk) + z_keyword(chunk)
```

There are no configurable DBSF parameters. If every score in one retriever is equal, that
retriever's normalized values are all zero and it contributes no discriminating signal. DBSF
can preserve a strong confidence gap that RRF ignores, but it is more sensitive to small
candidate pools and unusual score distributions.

### Weighted Score Fusion

Weighted fusion normalizes each retriever independently, then takes a weighted sum:

```text
Weighted(chunk) =
    normalized_vector_weight  * normalized_vector_score
  + normalized_keyword_weight * normalized_keyword_score
```

`vectorWeight` and `keywordWeight` must be non-negative and at least one must be non-zero.
The backend normalizes them to sum to one, so `2:1` and `0.667:0.333` express the same
preference.

The `normalization` parameter selects one of two methods:

- `minmax` maps each retriever's scores to `[0, 1]`. If all scores are equal, they all map to
  `1.0`. See [min-max normalization](https://en.wikipedia.org/wiki/Feature_scaling#Rescaling_%28min-max_normalization%29).
- `zscore` centers scores at zero with unit population variance. If variance is zero, all
  values map to `0.0`. See [standard scores](https://en.wikipedia.org/wiki/Standard_score).

Weighted fusion is useful when evaluation shows that one retriever is consistently more
reliable. Its weights and normalization should be tuned on representative queries rather than
chosen from raw score magnitudes.

### Union Only

Union Only merges and deduplicates the two candidate lists without constructing a meaningful
cross-retriever relevance ranking. Each chunk is ordered by its best zero-based rank across
the inputs; `1 / (1 + best_rank)` is stored only as a stable positional proxy.

Use Union Only when a downstream reranker will establish the final order. Without reranking,
the UI warns that vector rank 1 and keyword rank 1 are not inherently comparable.

## Reranking

Reranking is an optional stage after vector, keyword, or hybrid retrieval. A saved
`cross-encoder` provider reads each `(query, chunk text)` pair jointly, replaces the active
pool's score, sorts descending, and returns `output.resultLimit` results. This is the familiar
two-stage pattern described under
[learning to rank](https://en.wikipedia.org/wiki/Learning_to_rank#In_information_retrieval):
fast retrieval creates a candidate set and a more expensive model refines it.

Only candidates with non-empty `chunkText` can be reranked. Reranking improves precision only
within its input pool; it cannot recover a relevant chunk that the retriever or fusion stage
did not include. Increasing candidate limits can improve reranker recall but can also increase
latency.

The backend expects an HTTP service with a Jina/Cohere-style rerank contract: the request
carries `model`, `query`, `documents`, and `top_n`; each result carries `index` and either
`relevance_score` or `score`. Every candidate must come back scored — a response covering only
some of them is rejected rather than silently zero-filled.

### Ollama cannot rerank

**Ollama serves no rerank route on any path** — `/api/rerank`, `/v1/rerank` and `/rerank` all
answer `404`, verified against Ollama 0.32. This holds even when the reranker *model* is an
Ollama-published tag such as `qllama/bge-reranker-v2-m3`: Ollama can pull and store the GGUF,
but exposes only `/api/generate`, `/api/chat` and `/api/embed`, none of which produce a
cross-encoder relevance score. `/api/embed` on a reranker is not a substitute — a cross-encoder
has no meaningful single-sequence embedding, so the vectors it returns are noise.

Because of this, `cross-encoder` is served by its own `rerank_server` provider type rather than
by `ollama`. A reranker can no longer inherit Ollama's `:11434` defaults, which is what used to
make every search 404 and fall back to the un-reranked ordering.

### Running a reranker locally

Use **llama.cpp**. It is a single binary, needs no Python or torch, runs on CPU or Apple
Silicon, and serves the exact Jina/Cohere contract this backend speaks. Best of all it reads
the same GGUF Ollama already pulled, so there is nothing new to download.

```sh
brew install llama.cpp            # or: https://github.com/ggml-org/llama.cpp/releases
ollama pull qllama/bge-reranker-v2-m3
```

Resolve the GGUF blob out of Ollama's store and start the server:

```sh
BLOB=$(python3 -c "
import json, pathlib
m = pathlib.Path.home() / '.ollama/models/manifests/registry.ollama.ai/qllama/bge-reranker-v2-m3/latest'
d = json.loads(m.read_text())
print(next(l['digest'].replace(':', '-') for l in d['layers']
           if l['mediaType'].endswith('.image.model')))
")
llama-server -m ~/.ollama/models/blobs/$BLOB \
  --reranking --host 0.0.0.0 --port 8012 -c 2048
```

`--reranking` puts the model in rank-pooling mode; without it the server loads but has no
rerank route. `--host 0.0.0.0` matters under Compose — bound to the default `127.0.0.1` the
server is unreachable from the containers. Port `8012` avoids `8080`, which this stack gives
to the MCP server.

Verify the contract directly:

```sh
curl -sS -X POST http://localhost:8012/v1/rerank \
  -H 'Content-Type: application/json' \
  -d '{"model":"bge-reranker-v2-m3","query":"capital of France",
       "documents":["Paris is the capital of France.","Bananas are a fruit."],"top_n":2}'
```

A working server answers `{"results":[{"index":0,"relevance_score":7.78}, …]}`. Scores are raw
logits, not probabilities: they are unbounded and often negative, and only their *order* is
meaningful. A negative top score is normal and is not a failure signal.

Other servers speaking the same contract, if you outgrow llama.cpp:

| Server | Rerank path | Notes |
| --- | --- | --- |
| llama.cpp | `v1/rerank` | GGUF, CPU/Metal, no Python; the local default |
| Infinity | `rerank` | Python, batching; set `rerank_path` to `rerank` |
| TEI | `rerank` | Rust, GPU-oriented |
| vLLM | `v1/rerank` | GPU; highest throughput |
| Jina / Cohere | `v1/rerank` | Hosted; set `api_key` on the provider |

### 1. Create a cross-encoder provider

```sh
curl -sS -X POST http://localhost:8000/providers \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "local-reranker",
    "providerType": "rerank_server",
    "modelType": "cross-encoder",
    "config": {
      "url": "http://host.docker.internal",
      "port": 8012,
      "model_name": "BAAI/bge-reranker-v2-m3",
      "rerank_path": "v1/rerank"
    }
  }'
```

Use `http://host.docker.internal` (not `localhost`) when the server runs in Compose and the
reranker on the host — each container has its own loopback. Form defaults come from
`RERANKER_URL` / `RERANKER_PORT` / `RERANKER_PATH`; defaults are `model_name`
`BAAI/bge-reranker-v2-m3` and `rerank_path` `v1/rerank`, so set `rerank` instead when that is
the route your server exposes. `model_name` is passed through to the server, which llama.cpp
ignores (it serves whatever `-m` loaded) but Infinity and vLLM validate.

A misconfigured endpoint is not fatal: the stage falls back to the ordering it was given and
marks itself degraded, which the Search Lab's Inspect tab shows as a `Rerank (no-op)` column
with the reason. A 404 reports `No rerank route at <url>`, which means either the server does
not speak the rerank contract or `rerank_path` is wrong for it.

### 2. Enable it

```sh
curl -sS -X POST http://localhost:8000/search \
  -H 'Content-Type: application/json' \
  -d '{
    "configuration": {
      "runId": "<run-uuid>",
      "retrieval": {
        "mode": "hybrid",
        "vector": { "candidateLimit": 50 },
        "keyword": { "candidateLimit": 50 }
      },
      "fusion": {
        "strategy": "rrf",
        "candidateLimit": 30,
        "parameters": { "rankConstant": 60 }
      },
      "reranking": {
        "enabled": true,
        "providerId": "<cross-encoder-provider-uuid>"
      },
      "output": { "resultLimit": 5 }
    },
    "source": { "inputs": [{"id":"q1","text":"your query"}] }
  }'
```

The provider ID and a positive final result limit are required. An unknown ID or a
non-cross-encoder provider returns HTTP 400. A runtime rerank failure is logged and degrades
to the input pool's original order, capped to `output.resultLimit`, so an otherwise valid
search still succeeds.

Unlike ingestion, reranking is **not** part of a run snapshot: it is selected per search.

## Comparing scores across strategies

Scores from different strategies do not share a scale. A BM25 raw score, a Qdrant similarity
score, any fusion score, and a reranker score are not comparable in magnitude. BM25 results
stored at the retrieval stage are lower-is-better; vector, fusion, and reranker scores are
higher-is-better.

**Compare rankings, not score values.**

## Choosing a starting configuration

| Goal | Suggested starting point |
| --- | --- |
| Exact identifiers, names, or legal terms | Keyword, 30–50 candidates, final 10 |
| Paraphrases and conceptual similarity | Vector, 30–50 candidates, final 10 |
| General-purpose retrieval | Hybrid, 50 vector + 50 keyword, RRF pool 30, final 10 |
| Best top-of-list precision | Retrieve broadly, fuse to 30–100 candidates, rerank to 5–10 |
| Test a learned reranker's value without fusion effects | Vector or keyword plus reranking |
| Let the reranker make all cross-retriever ordering decisions | Hybrid + Union Only + reranking |

These are starting points, not universal defaults. Compare configurations on the same saved
queries and use [retrieval evaluation](#retrieval-evaluation) before adopting one.

## Possible search improvements

The following ideas are **not implemented**. They are candidates for future work and should be
validated against representative evaluation sets before becoming defaults.

| Area | Candidate method | Potential value | Main cost or risk |
| --- | --- | --- | --- |
| Lexical retrieval | Language-aware analyzers, stemming, phrase/proximity operators, fielded BM25/BM25F | Better handling of morphology and structured documents | Index schema and language-specific configuration |
| Learned sparse retrieval | [SPLADE](https://arxiv.org/abs/2107.05720) | Semantic expansion while retaining sparse term matching | Another model and a larger sparse index |
| Late interaction | [ColBERT](https://arxiv.org/abs/2004.12832) | Token-level semantic matching that can outperform one-vector-per-chunk retrieval | Larger indexes and more query-time computation |
| Query processing | [Query expansion](https://en.wikipedia.org/wiki/Query_expansion), multi-query retrieval, or pseudo-relevance feedback | Higher recall for short or ambiguous queries | Query drift, extra model calls, and more candidates |
| Fusion | CombSUM/CombMNZ, [Borda count](https://en.wikipedia.org/wiki/Borda_count), robust/quantile normalization, or query-adaptive weights | More choices for corpora where RRF or fixed weights underperform | More parameters and greater overfitting risk |
| Diversification | Maximal Marginal Relevance or result clustering | Reduces near-duplicate chunks and broadens coverage | Can demote the single most relevant passage |
| Learned ranking | Train a [learning-to-rank](https://en.wikipedia.org/wiki/Learning_to_rank) model from judgments or interaction data | Query-dependent use of retrieval, metadata, and quality signals | Requires sufficient unbiased labels and model operations |
| Filtering | Metadata, language, date, document-type, tenant, or access-control filters | Narrows retrieval to the valid search space before ranking | Filter semantics must be supported consistently by Qdrant and PostgreSQL |
| Context assembly | Neighbor-chunk expansion or parent/child retrieval after ranking | Returns enough surrounding context without indexing only large chunks | More deduplication and evaluation complexity |
| Operations | Execute hybrid retrievers concurrently; add timeouts, caching, batched reranking, and circuit breakers | Lower and more predictable latency | Concurrency limits and cache invalidation |
| Tuning | Grid or Bayesian search over candidate depths, fusion parameters, and result limits using evaluation metrics | Replaces guesswork with corpus-specific settings | Compute cost and evaluation-set overfitting |
| Evaluation UI | Reuse the staged Search form for evaluation runs and parameter sweeps | Makes all fusion, reranking, and limit choices comparable without hand-written API requests | More run combinations and result-presentation complexity |

A practical implementation order is: parallel hybrid retrieval and timeout controls; metadata
filters; evaluation-driven tuning of the existing limits and fusion parameters; then new
retrievers or learned ranking once the evaluation corpus is large enough to justify them.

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

## Inspecting one search

The **Inspect** tab of the Search page (`/?tab=inspect&search=<uuid>`) takes a single persisted
execution apart. Where **Compare** puts several searches side by side at one stage, Inspect is
the opposite pivot: one search seen through every stage it passed, plus the vector geometry its
retrieval actually happened in. The **History** tab's **Inspect** button opens the selected run
here directly.

### Score trace

One row per candidate, one column per stage that ran, each cell carrying that stage's score,
the rank it implied, and how far the chunk moved. Candidates a retriever produced but the
pipeline **dropped** keep their rows — a high-scoring chunk that never reached the output is
usually the most informative row on the page when tuning limits.

Two things to keep in mind while reading it:

- **Scores are not comparable between columns.** Cosine similarity, BM25, an RRF score and a
  cross-encoder score are four different scales; only rank movement is comparable across
  stages. The BM25 column is sign-flipped for display (it is stored negated, see
  [Keyword search](#keyword-bm25-search)) so every column reads higher-is-better.
- **RRF scores say nothing about relevance.** They are derived from rank position alone, so a
  fusion score measures how well the two retrievers agreed, not how good the chunk is.

The bump chart above the table plots rank against stage. Parallel lines mean a stage changed
nothing; a braid means it reordered aggressively. Hovering any row or line highlights that
chunk in both the chart and the vector plot.

Searches saved before stage snapshots existed show only their final results; the tab says so
rather than implying the pipeline had one stage.

### Vector space

The query, its results, and a configurable slice of the surrounding corpus, projected into 2D
or 3D. This answers what a ranked list cannot: whether the query landed inside a tight cluster
(explaining near-identical results), or in empty space (explaining why even the top hit is
weak).

| Scope | Shows |
| --- | --- |
| Query + results | Only the query and the chunks it returned |
| Result documents | Every chunk of the documents the results came from — did the best chunk of each document win? |
| Whole dataset | Every chunk in the run, capped by **Context points** — where the query sits in the corpus, and which neighbourhoods it missed |

| Algorithm | Preserves | Cost |
| --- | --- | --- |
| PCA | Global structure; distances between far-apart points stay meaningful | One SVD — re-runs automatically on every change |
| t-SNE | Local neighbourhoods; separates clusters, but the gaps *between* clusters are meaningless | Iterative — runs on demand via **Run projection** |
| UMAP | Local structure with more global layout retained than t-SNE | Iterative — runs on demand |

Query and chunks are always reduced in a **single joint fit**, which is what makes "the query
sits inside this cluster" a true statement about the layout. Result chunks are fetched by ID
before the context cap is applied, so raising or lowering **Context points** can never sample
away the hits being inspected; when the background is truncated the footer says so, along with
each plotted axis's share of the original variance under PCA.

Drag to rotate in 3D, scroll to zoom, hover a point for its text.

## Comparing searches

The **Compare** tab of the Search page (`/?tab=compare`) compares searches that were already
executed and persisted. It does not run retrieval and computes no metrics — it is inspection
and comparison. For scoring, use [retrieval evaluation](#retrieval-evaluation).

Run each configuration from the **Search** tab first — for example vector, keyword, each hybrid
fusion strategy, and reranked variants on the same query. The **History** tab lists every
saved launch; opening one shows its stored results, and **Compare** queues it into the Compare
tab.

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
- **Retrieval method** and **Top K** — the current UI's simplified controls, passed through
  the production search path via the legacy configuration mapping. Hybrid therefore uses RRF
  with rank constant 60 and the same `topK` for both retrievers, fusion, and output.
- **Match threshold** — how much of an expected passage a retrieved chunk must cover to count
  as a hit.

REST callers can instead put the staged configuration under the evaluation request's
`searchConfig` field (without `runId`, which the runner adds for each selected pipeline). This
supports independent limits, every fusion strategy, and reranking even though the current
Evaluation UI does not expose those controls yet.

If any judgment is stale, the run is blocked until you review it. A failing query is recorded
with its error and counted rather than abandoning the run. Each run snapshots the selected
pipelines, complete supplied search configuration, matching policy, and corpus fingerprint.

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
