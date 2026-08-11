# Evaluation

Evaluation answers one question: **when a user asks something, does this pipeline put the
right passages in front of them, and how early?** You mark the passages that answer a query
once, against the [dataset](datasets.md) rather than against any pipeline's chunks, and every
pipeline built from that dataset can then be scored on that same ground truth — including
pipelines that do not exist yet.

It scores retrieval only. Factuality, faithfulness, and answer-similarity scoring are out of
scope: they need an LLM in the loop, add their own scoring error, and confound "the retriever
missed it" with "the generator ignored it". Embeddorium stops at retrieval, and so does its
benchmark.

The work happens on the **Evaluation** pages:

| Page | Route | What you do there |
| --- | --- | --- |
| Evaluation sets | `/evaluation` | Create, duplicate, and delete sets; see corpus state |
| Set builder | `/evaluation/{setId}` | Add queries, mark relevant passages, review staleness |
| Runs | `/evaluation/{setId}/runs` | Configure and launch runs, read and compare scores |

## The data model

Five entities. A set belongs to exactly one prepared dataset, a case is one query inside a
set, and a judgment is one graded character span inside one canonical document:

```text
Search Query
├── interactive search executions
└── Evaluation Cases

Prepared Dataset
└── Evaluation Set                     (pins the dataset's corpus fingerprint)
    ├── Evaluation Case                (one Search Query each)
    │   └── Relevance Judgment         (document, [start, end), grade, quote, quote hash)
    └── Evaluation Run                 (every annotated case × every selected pipeline)
        └── Run Result                 (ranked hits + why each did or did not match)
```

| Entity | Table | What it is |
| --- | --- | --- |
| Evaluation set | `evaluation_sets` | The benchmark: its dataset, its pinned corpus identity, its cases |
| Evaluation case | `evaluation_cases` | One search query plus its expected evidence in the corpus |
| Relevance judgment | `relevance_judgments` | One graded ground-truth passage: document, span, quote, hash |
| Evaluation run | `evaluation_runs` | One execution, with an immutable config and corpus snapshot |
| Run result | `evaluation_run_results` | One (run, pipeline, case) outcome: ranked hits, per-case metrics, latency |

Nothing here references a chunker, an embedding model, a vector collection, or a chunk ID.
Ground truth is `(document, character span, grade)`, which is what lets one set score
pipelines whose chunk boundaries differ completely. See
[Domain model](architecture.md#domain-model-and-persistence) for how these sit beside the rest
of the schema.

### Why ground truth points at dataset passages

A **relevance judgment** is a character span in a *canonical parsed dataset document* with a
grade — deliberately not a chunk reference:

1. **Chunks do not exist yet.** Annotation happens on the prepared corpus, before any chunker
   has run.
2. **Chunk boundaries are what you are measuring.** Per-chunk ground truth could not compare a
   500-character chunker against a 4000-character one.
3. **Annotation is expensive.** Ground truth annotated once against the corpus scores every
   pipeline you ever build from it.

This is the same [corpus/index split](index.md#the-core-idea-corpus-and-index-are-separate)
that separates a dataset from a pipeline, applied to measurement.

## Create an evaluation set

On **Evaluation → New set**, name it and pick a **prepared** dataset. The set pins that
dataset's corpus identity as of now, and the dataset is chosen once — the annotation
workspace never asks again.

```sh
curl -sS -X POST http://localhost:8000/evaluation-sets \
  -H 'Content-Type: application/json' \
  -d '{"name":"support-questions","datasetId":"<dataset-uuid>","description":"FAQ coverage"}'
```

You do not need a pipeline yet. You will need at least one **completed** pipeline built from
the same dataset before you can run anything.

**Duplicate** copies every case and judgment into a new set and re-pins it to the corpus as it
is *now*, rather than inheriting the source set's pin — so if the corpus did move, the copy is
immediately reported stale instead of carrying the staleness forward invisibly. **Delete** is
refused with a `409` when completed runs reference the set; confirming a second time passes
`?force=true` and destroys the runs along with it.

## Annotate

The set builder is three columns: the queries, where to look, and the text being read and
marked.

### Add queries

In the left column, type a query or pick one from the shared library. Either way you get a
first-class [search query](retrieval.md#search-queries), usable in interactive search and
search comparison too — a case never holds a private copy of the text. Referencing an ad-hoc
query from a case promotes it to saved, so it stays findable in the picker afterwards. The
same query cannot appear twice in one set (`409`).

### Mark relevant passages

With a query selected:

1. Find a document in the middle column. The filter searches the whole corpus, not only the
   loaded page, and documents already carrying a marked passage for this query are flagged.
2. Click to open the canonical parsed text in the right column.
3. **Select the relevant text with the mouse.**
4. Choose a grade.

| Grade | Value | Meaning |
| --- | --- | --- |
| Highly relevant | `3` | Directly and completely answers the query |
| Relevant | `2` | Answers the query |
| Partially relevant | `1` | Contributes part of the answer |

The scale is [graded relevance](https://en.wikipedia.org/wiki/Relevance_(information_retrieval)),
and the numbers are not labels — they feed the nDCG gain `2^grade - 1` directly, so the values
`1`/`2`/`3` are worth gains of `1`/`3`/`7`. Mark several passages per query, across several
documents; each can carry a free-text note, and a grade can be changed or the judgment deleted
afterwards.

Offsets are computed from your selection; you never type them. The viewer renders canonical
text in a `<pre>` with no Markdown rendering or whitespace collapsing, so a DOM selection
offset equals a canonical character offset — and when a large document is shown as a window,
the window's absolute start is added back. The server then **re-reads the quote from the
canonical document** at those offsets and rejects a mismatch, so a viewer-side offset bug fails
loudly at annotation time instead of silently corrupting the benchmark. Marking the identical
span twice for one query is refused (`409`).

```sh
curl -sS -X POST http://localhost:8000/evaluation-cases/<case-uuid>/judgments \
  -H 'Content-Type: application/json' \
  -d '{"documentId":"<document-uuid>","startOffset":1840,"endOffset":2216,
       "grade":3,"expectedQuote":"Refunds are issued to the original payment method…"}'
```

### Queries with no answer in the corpus

If the corpus genuinely has no answer, use **No answer in dataset** on the case. That is an
assertion of ground truth, treated differently from "not annotated yet" — scoring the two the
same way would reward a pipeline for retrieving nothing. A case cannot hold both marked
passages and this flag; clear one before setting the other (`409`).

Such a case counts as annotated and is executed by a run, but it reports no retrieval-quality
metrics: there is nothing to find, so a score of `0` would be a lie and a score of `1` would be
unearned. It is excluded from the averages rather than scored, and its row in the results table
shows every result unmatched.

### Suggested passages

Under **Suggest**, pick existing pipelines and let them propose candidate spans for the
selected query — [pooling](https://en.wikipedia.org/wiki/Cranfield_experiments), the standard
way to avoid reading a whole corpus by hand. Results are pooled across the chosen pipelines,
deduplicated by span, and ordered by their best rank.

This is only an annotation aid. Accepting a suggestion stores an ordinary canonical dataset
span, identical to what manual browsing produces, and the suggesting pipeline is not recorded
on the set — so ground truth never inherits a dependence on the retriever that found it.
Suggestions run the default search configuration, not the one you have set up for a run.

## Corpus pinning and stale annotations

Judgments are offsets into canonical documents. If a dataset is prepared again and its text
changes, those offsets could silently designate *different text* — confident, wrong benchmark
numbers, the worst outcome for an evaluation tool because nothing looks suspicious.

Detection works at two levels:

- **Corpus fingerprint** (coarse) — a sha256 over the sorted `document_id:text_hash` pairs,
  pinned on the set at creation. The dataset's `preparation_generation` counter bumps whenever
  preparation starts, but the *fingerprint* is authoritative: a re-preparation producing
  byte-identical text leaves the set **in sync**, so unchanged corpora never force pointless
  re-annotation.
- **Per-judgment quote hash** (fine) — each judgment stores its exact selected text and hash.
  Re-slicing at the stored offsets and re-hashing localizes exactly which judgments broke, and
  catches the dangerous case the fingerprint cannot pinpoint: offsets that still resolve but
  now cover different text.

The badge on every evaluation page reports the coarse level:

| Corpus state | Badge | Meaning |
| --- | --- | --- |
| `current` | Ground truth in sync | The dataset text is unchanged since the passages were marked |
| `stale` | Dataset changed — review | The dataset was prepared again and its text changed |
| `unknown` | Not verified yet | Nothing pinned — the dataset has never completed preparation |

What blocks a run, though, is the fine level: a broken judgment, not a moved fingerprint. If
the fingerprint changed but every judgment still re-slices to identical text — documents added
elsewhere in the corpus, say — the ground truth is intact and runs proceed.

| Event | Result |
| --- | --- |
| Document deleted | Its judgments are reported stale |
| Re-prepared, text changed | Set marked stale; affected judgments listed with what the offsets now resolve to |
| Re-prepared, text identical | Set stays in sync; no action needed |
| Any judgment stale | Evaluation runs are **blocked** until reviewed |
| Query text edited | Historical executions and completed runs unchanged |
| Pipeline rebuilt or deleted | The set is untouched; completed runs keep the pipeline's name for provenance |

`GET /evaluation-sets/{id}/staleness` returns the pinned and current fingerprints, every stale
judgment with a reason and the text its offsets now resolve to, and `isRunnable`. Review the
affected passages — delete and re-mark them — then explicitly re-pin the set with **I have
reviewed these — re-pin**. Re-pinning is never automatic: if it were, stale ground truth would
quietly become authoritative again, which is exactly the failure this mechanism exists to
prevent.

## Run an evaluation

The **Runs** page has a Configure tab and a Runs tab. Configuring a run is three decisions:

- **Pipelines to score** — only pipelines built from this set's dataset are listed, and only
  completed ones are selectable; the rest are shown greyed out so a pipeline you expected to
  find is explained rather than missing. Comparing across corpora is meaningless: the
  ground-truth offsets index documents a foreign pipeline never saw, and the API refuses it
  with a `409`.
- **Search configuration** — the full staged form the [Search Lab](retrieval.md#search-pipeline)
  uses: retrieval method, candidate limits, fusion, reranking, and output limit. **Start from**
  adopts an earlier run's configuration or a saved search, which is how you change one stage
  without retyping four. Nothing is persisted between visits; the meaningful starting point for
  the next run is an earlier run, offered explicitly rather than restored silently.
- **Scoring → match threshold** — how much of a marked passage a retrieved chunk must cover to
  count as a hit. This is the one setting that changes the numbers without changing what was
  retrieved, which is why it sits in its own panel. See
  [What counts as a hit](#what-counts-as-a-hit).

The launch bar states the cost before charging it: a run is *annotated queries × selected
pipelines* real searches, and it lists every reason it cannot start yet.

Each query is executed through `search_db` — the exact function serving interactive `/search` —
so a benchmark measures the implementation you actually ship, not a parallel one. Every
evaluated query therefore also lands in normal [search history](retrieval.md#history-api) and
stays inspectable there.

```sh
curl -sS -X POST http://localhost:8000/evaluation-sets/<set-uuid>/runs \
  -H 'Content-Type: application/json' \
  -d '{
    "pipelineIds": ["<pipeline-uuid>", "<other-pipeline-uuid>"],
    "searchConfig": {
      "retrieval": {
        "mode": "hybrid",
        "vector": { "candidateLimit": 50 },
        "keyword": { "candidateLimit": 30 }
      },
      "fusion": { "strategy": "rrf", "candidateLimit": 40 },
      "output": { "resultLimit": 10 }
    },
    "minCoverage": 0.5
  }'
```

| Field | Default | Purpose |
| --- | --- | --- |
| `pipelineIds` | required | Pipelines to score; each must be completed and built from this set's dataset |
| `searchConfig` | `{}` | Passed to the production search path verbatim; the runner adds `runId` per pipeline |
| `minCoverage` | `0.5` | Fraction of a marked passage a chunk must cover to count as a hit |
| `matchMode` | `coverage` | `coverage`, `any_overlap`, or `containment` — API only, not exposed in the UI |
| `kValues` | `[1, 3, 5, 10]` | Cutoffs to compute every metric at — API only |

The run is executed synchronously inside the request, so the POST returns the completed run
with its scores. A run refuses to start when any judgment is stale (`409`) or when the set has
no annotated cases (`409`). A query that fails mid-run is recorded with its error and counted,
never averaged in — the run continues, and only a run where *every* query failed is marked
`failed`.

Each run snapshots the selected pipelines and their names, the complete supplied search
configuration, the match policy, the K values, the case count, and the corpus fingerprint. That
snapshot is what keeps a finished run interpretable after the set, the queries, and the
pipelines have all moved on; run results deliberately carry no foreign key to the pipeline, so
deleting a pipeline never deletes the evidence of how it scored.

## What counts as a hit

A retrieved chunk is a **hit** when it is **in the same document** as a judgment and its
canonical offsets **overlap** that judgment's, per the configured policy. Matching is
deliberately not by text equality (chunk text legitimately differs from the judged quote) nor
by chunk ID (ground truth has none).

| Mode | Rule |
| --- | --- |
| `coverage` (default) | At least `minCoverage` of the judgment's characters fall inside the chunk. Default `0.5` |
| `any_overlap` | Any non-empty intersection. For diagnosis, never a headline metric |
| `containment` | The chunk fully contains the expected passage. Strictest |

Coverage is measured against the **expected passage**, not the chunk. A 4000-character chunk
fully containing the 100-character answer covers 2.5% of itself but 100% of what was needed —
a perfect hit. Measuring against the chunk would punish large chunks for being large. A
one-character boundary intersection is not a hit, because counting it would inflate every
metric.

```text
document:      ......[=========== retrieved chunk ===========].............
judgment:      .............[== expected passage ==]......................
                            └── 100% covered → hit at any threshold

document:      ......[== retrieved chunk ==]............................
judgment:      ....................[== expected passage ==]..............
                                   └── 30% covered → miss at the 50% default
```

Every retrieved result stores its decision, so the UI can explain a result without recomputing
anything:

| Field | Meaning |
| --- | --- |
| `matched` | Whether this result counted as a hit |
| `judgmentId` | The best judgment it matched — highest coverage, ties broken by grade |
| `matchedJudgmentIds` | *Every* judgment it matched; one chunk can cover several, and Recall needs all of them to deduplicate |
| `overlapChars` / `coverage` | How many characters overlapped, and what fraction of the expected passage that is |
| `grade` | The grade of the matched judgment |
| `reason` | Human-readable: `covered 78.4% of the expected passage`, `right document, no overlap with any expected passage`, `overlap too small: …`, `different document`, `retrieved chunk has no canonical offsets` |

A chunk whose [chunker recorded no offsets](plugins.md#chunkers) cannot be judged either way.
It is reported with an explicit reason and never scored as a miss, because a *tracking* gap is
not a *retrieval* gap.

## Metrics

Every metric is computed at each cutoff in the run's `kValues` — 1, 3, 5, and 10 by default —
from the saved judgments and the ranked results alone. They are pure functions of
`(ranked match decisions, expected passages, k)` with no I/O, so they can be tested against
hand-worked examples.

| Metric | What it tells you |
| --- | --- |
| **Hit Rate@K** | Did at least one expected passage appear in the top K? Binary per query; the aggregate is the fraction of queries with a hit. See [evaluation measures](https://en.wikipedia.org/wiki/Evaluation_measures_(information_retrieval)) |
| **[Recall@K](https://en.wikipedia.org/wiki/Precision_and_recall)** | What fraction of *distinct* expected passages were found? Gives partial credit when a query has several |
| **[MRR@K](https://en.wikipedia.org/wiki/Mean_reciprocal_rank)** | Reciprocal rank of the first relevant result — `1.0` at rank 1, `0.5` at rank 2. How far the user must read |
| **[nDCG@K](https://en.wikipedia.org/wiki/Discounted_cumulative_gain)** | Graded ranking quality in `[0, 1]`: gain `2^grade - 1` discounted by `log2(rank + 1)`, normalized by the ideal ordering |
| **Passage Coverage@K** | How much of the annotated ground-truth *text* the retrieved chunks covered, unioned per document |
| **[Precision@K](https://en.wikipedia.org/wiki/Precision_and_recall)** | Fraction of the top K that matched a judgment. Computed and shown per query, deliberately not a headline |

Three of these carry decisions worth knowing about:

- **Recall deduplicates.** One chunk can overlap several expected passages and several chunks
  can overlap the same one. Counting matches instead of distinct judgments would let a pipeline
  score 100% recall by returning ten chunks that all cover one passage while missing the other
  three.
- **nDCG credits each passage once**, at the highest rank it was found at. Otherwise
  repeatedly retrieving one passage would push the score past the ideal ordering and above 1.
  The exponential gain is chosen over a linear one so a highly relevant passage is worth
  materially more than two partially relevant ones.
- **Passage Coverage catches bad chunking.** A pipeline can score a perfect Hit Rate while
  every retrieved chunk clips the relevant section in half: Hit Rate says "found it", coverage
  says "you returned 40% of what mattered". It rewards the opposite case fairly too — when one
  relevant section is split across three retrieved chunks, their union covers it fully and
  coverage reports `1.0` even though no single chunk did.

**Precision is not promoted** because it divides by *all* retrieved results, which assumes
every unjudged result is irrelevant. Annotation here is not exhaustive — you mark the passages
you find, and a pipeline may legitimately retrieve a genuinely relevant passage nobody got
round to judging. Counting that as a false positive would report a pipeline as worse than it
is. Hit Rate, Recall, MRR, and nDCG only ever divide by things you *did* judge, so they stay
honest under partial annotation.

The aggregate for a pipeline is the plain mean of each metric across the annotated cases that
reported metrics; cases marked "no answer in dataset" report none and are simply absent from
the average. Alongside them, and never blended into them, sit the operational numbers: mean
and max latency, mean result count, and failed-query count. A fast pipeline that retrieves the
wrong passages is not a good pipeline, and a single blended score would hide that.

## Reading a run

The Runs tab lists every run for the set; opening one shows:

- **Aggregate cards per pipeline** — Hit Rate, Recall, MRR, nDCG, and Passage Coverage at the
  selected K, with the operational line beneath. With two or more pipelines the first is the
  baseline and the others show deltas in **percentage points**, the unit the values are
  already in.
- **Metrics at K** — switches every card and cell between the run's K values.
- **Per-query results** — one row per query, one column per pipeline. Each cell is a rank
  ribbon: one fixed-width cell per returned result in rank order, lit where the result matched
  ground truth, at full strength for grade 3 and weaker for a partial grade. Results the
  chunker gave no offsets for are drawn distinctly and never as misses. This is the one thing
  averaged percentages cannot say — "recall 60%" is the same number whether the passages came
  back at ranks 1–3 or 8–10, and those are different pipelines to ship.
- **Filters** — `All`, `Hit everywhere`, `Missed somewhere`, and `Low recall` (found something
  but missed most of it, where a healthy Hit Rate hides a real problem).
- **Drill-down** — clicking a cell lists the retrieved results with score, chunk offsets,
  source URL, the match explanation, and a text preview.
- **Provenance** — the search configuration, the match policy, the corpus generation and
  fingerprint, and the completion time this run was scored under.

| Symptom | Reading |
| --- | --- |
| Hit at rank 1 | Working well |
| Hit at rank 8 | Ranking problem — consider [reranking](retrieval.md#reranking) |
| Right document, no overlap with any expected passage | Retrieved the right file, wrong section |
| `overlap too small` on most results | Chunk boundaries land beside the passage — or the threshold is too strict |
| Hit but low Passage Coverage | Chunking split the relevant passage badly |
| Hybrid worse than semantic | Fusion or reranking is hurting ordering — see [fusion algorithms](retrieval.md#fusion-algorithms) |
| `retrieved chunk has no canonical offsets` | The chunker does not report offsets, so this pipeline cannot be scored precisely |

Over the API, `GET /evaluation-runs/{id}` returns the aggregates keyed by pipeline ID and the
full per-query results with their match decisions:

```sh
curl -sS http://localhost:8000/evaluation-runs/<run-uuid> \
  | jq '.metrics | to_entries[] | {pipeline: .value.pipelineName,
                                   hitRate: .value["hitRate@10"],
                                   ndcg: .value["ndcg@10"],
                                   latency: .value.operational.meanLatencyMs}'
```

The list endpoint `GET /evaluation-sets/{id}/runs` omits per-query results, which are large.

## Troubleshooting

| Message | Cause |
| --- | --- |
| `N judgment(s) no longer match the dataset text` | The corpus moved under the ground truth. Review and re-mark, then re-pin |
| `This evaluation set has no annotated cases yet` | Every case is empty. Mark a passage, or declare "no answer in dataset" |
| `Pipeline '…' was built from a different dataset` | Only pipelines over this set's dataset can be scored |
| `This query is already in the evaluation set` | One query, one case per set |
| `The selected text does not match the document at those offsets` | The viewer transformed the text before measuring the selection — a client bug, caught server-side |
| `That passage is already marked for this query` | The identical span is already a judgment; change its grade instead |
| `Remove the marked passages before declaring this query has no answer` | The two assertions contradict; clear one first |
| `This query is used by N evaluation case(s)` | Deleting a search query is refused while a case needs it |
| `This set has N evaluation run(s)` | Deleting a set destroys its runs; confirm again to force it |
| No pipelines listed | Nothing has been indexed from this dataset yet — see [Ingestion](ingestion.md#pipelines) |

## Limitations

- A run executes synchronously inside the HTTP request. There is no progress reporting, no
  cancellation, and a large set against several pipelines holds the connection open for the
  whole run.
- The UI exposes only the match *threshold*; `matchMode` and `kValues` are API-only.
- Candidate suggestions always use the default search configuration, not the one configured
  for a run.
- `rerankLatencyMs` exists on a run result but is never populated; only total search latency
  is recorded.
- Cases marked "no answer in dataset" cost a search per pipeline but contribute to no metric.
- Evaluation is not exposed over [MCP](mcp-server.md#limitations) — sets, judgments, and runs
  are UI and REST only.
- There is no export of a set or a run to a portable benchmark format.
