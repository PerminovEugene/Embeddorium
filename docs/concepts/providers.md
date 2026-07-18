# Providers

A **provider** is a saved model endpoint and capability, stored in PostgreSQL:

```text
Provider { id, name, provider_type, model_type, config, created_at }
```

`provider_type` identifies a discovered runtime adapter. `model_type` identifies
the capability, such as `embedding` or `cross-encoder`. The flat `config` JSON
object is validated against the connection fields from the adapter plus the
fields from the selected capability handler.

## Built-in provider types

| Type | Capability | Configuration |
| --- | --- | --- |
| `mock` | `embedding` | `mock_dim` (default `4096`) |
| `ollama` | `embedding` | `url`, `port`, `model_name` |
| `ollama` | `cross-encoder` | `url`, `port`, `model_name`, `rerank_path` |
| `openai` | `embedding` | `url`, optional `port`, optional `api_key`, `model_name` |

Defaults are published by `GET /providers/configs`. Ollama defaults to the
embedding base URL split into URL and port and model `qwen3-embedding`. OpenAI
defaults to `https://api.openai.com/v1` and `text-embedding-3-small`.

The `cross-encoder` capability is registered under the `ollama` type, but its
URL may point to vLLM, Infinity, TEI, or another compatible rerank server. See
[Configure reranking](../guides/retrieval/configure-reranking.md).

## Provider snapshots

An ingestion run requires a provider whose `model_type` is `embedding`. The
entire provider record is copied into `actor_configs.embed_chunks.provider`.
Both ingestion and semantic query embedding resolve their client from that
snapshot, so a search uses exactly the model the run indexed with.

Hybrid reranking is different: it accepts the ID of a current `cross-encoder`
provider at search time and is not part of the ingestion snapshot.

## Networking

Provider URLs must be reachable from the process making the request. The
embedding worker and API server run in containers under Compose, so a model on a
Docker Desktop host is normally reached through `http://host.docker.internal`,
not `localhost`. See [Troubleshooting](../reference/troubleshooting.md) if Ollama
is unreachable.

To add a new provider type, see
[Add an embedding provider](../guides/extensions/add-an-embedding-provider.md).
