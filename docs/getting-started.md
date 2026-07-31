# Getting started

Install Embeddorium and run one dataset end to end, from a provider to your first search.

## Before you start

Once you have run every installation command from the [README](../README.md#quick-start),
you should have a fully working application.

To generate real embeddings you need either a local [Ollama](https://ollama.com/download)
install or an [OpenAI](https://openai.com/) API key. You can also start with the mock
provider: its results are random, but they are enough to learn the basics of the project
before you switch to a real model.

## Quick start

Let's build our first workflow.

### 1. Create a provider

A provider is an abstraction around a model, so the same configuration can be reused across
pipelines and searches. As mentioned above, you can use a local model, a remote one
(currently only OpenAI), or the mock provider.

In the navigation, go to **Providers** and create an embedding provider — plus a
cross-encoder, if you have one available.

<img src="assets/screenshots/create_provider.png" alt="Create a provider">

You can find more details in [Providers](plugins.md#providers).

### 2. Create a dataset

A dataset is a collection of documents to process for later retrieval. Embeddorium supports
web sources out of the box, as well as local files placed in the `./sources` folder. For this
example, let's index the Wikipedia pages about RAG, starting from
<https://en.wikipedia.org/wiki/Retrieval-augmented_generation>.

<img src="assets/screenshots/create_dataset.png" alt="Create a dataset from a Wikipedia source">

You can find more details in
[Datasets and sources](ingestion.md#datasets-and-sources).

### 3. Prepare the dataset

Before a dataset can be indexed, it has to be prepared. In this phase each web page is
crawled and parsed, and child links are processed the same way. Switch to the **Preparation**
tab, fill out the form, and press **Prepare dataset**.

I would recommend keeping the depth level no higher than 2 for that link. Otherwise you may
end up indexing so many pages that it takes hours, or even days.

<img src="assets/screenshots/prepare_dataset.png" alt="Prepare the dataset">

You can find more details in [Preparing a dataset](ingestion.md#preparing-a-dataset).

### 4. Create and launch a pipeline

A pipeline is the recipe that turns a prepared dataset into searchable data.

Go to **Indexing → Pipelines**, press **New pipeline**, give it a name, and select the
`Wiki rag` dataset and the embedding provider from steps 1 and 2. A pipeline is split into
small actors, and each actor has its own configuration section. When you have finished
configuring it, press **Create pipeline**.

<img src="assets/screenshots/create_pipeline.png" alt="Create an indexing pipeline">

Note that the pipeline does not do any work yet. You need to find it in the pipelines list
and press **Launch**. After that you can go and get a coffee — it will most probably take a
while.

You can find more details about pipeline configuration in
[Pipelines](ingestion.md#pipelines).

### 5. Watch indexing

To see the working details of a pipeline, go to the **Indexing Runs** tab and select the run.

The page polls a running job every 10 seconds and shows per-document status, errors, and
chunk counts.

<img src="assets/screenshots/watch_indexing.png" alt="Watch an indexing run">

The run reaches `completed` when no pipeline document is still active and every scheduled
embedding batch has finished. Vectors appear in the Qdrant dashboard at
<http://localhost:6333/dashboard>; canonical artifacts appear under `tmp/datasets/`.

### 6. Run a search

When indexing has finally finished, it's time to find something in it!

Let's switch to the **Search** page.

We are going to search across the dataset, so first select **In indexed dataset**, then pick
the finished pipeline from step 5.

Next, in the configuration, choose how to search. If you are not familiar with all of this —
no worries: just select **Vector** as the **Retrieval mode** and leave the rest of the search
configuration at its defaults.

Finally, we need to enter the query that describes what we want to find in our dataset. One
of the most popular metrics used in RAG is the dot product, and our initial source link has a
direct link to the article about it (<https://en.wikipedia.org/wiki/Dot_product>), so that
page should be indexed as well. Let's search for `What does the dot product measure`.

At the bottom you will find the **Save run to Search Lab** switch — let's turn it on. Without
it, the results are not saved to the database, so we would not be able to inspect them in
detail or return to them later.

<img src="assets/screenshots/run_search.png" alt="Configure a search over the indexed dataset">

Press **Search**, and after a short wait a table appears with the most relevant text chunks
retrieved from the indexed dataset.

If you selected the mock provider, the results will look something like this — completely
random:

<img src="assets/screenshots/random_results.png" alt="Mock results">

But if you selected a real embedding model, even a weak one, you'll get something meaningful:

<img src="assets/screenshots/real_result.png" alt="Real results">

Continue with [Retrieval](retrieval.md) to configure independent candidate limits, fusion, and
reranking, and to inspect the results in more depth.

### Stop or remove

When you have finished working with Embeddorium, don't forget to shut it down.

```sh
docker compose down       # stop
```

Or, if you did not like the project and want to delete everything:

```sh
docker compose down -v    # also delete PostgreSQL, Qdrant, and RabbitMQ volumes
```

