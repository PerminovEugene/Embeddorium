"""Reads an Ollama server's model catalogue over HTTP.

Backs :meth:`OllamaProviderType.discover_models` — the "Scan for models" action
in the provider form. Underscore-prefixed like the other client modules so
plugin discovery skips it and ``httpx`` is only imported when a scan actually
runs.

Two calls per scan, because Ollama splits the catalogue from the metadata:

- ``GET /api/tags`` lists the pulled models (name, size, ``details``).
- ``POST /api/show`` per model returns its ``capabilities`` — the only
  authoritative signal for "this model can embed". Newer servers report
  ``["embedding"]`` for embedders and ``["completion", ...]`` for generators.

The per-model call is what makes a model's capability trustworthy, so it is
worth the N extra round-trips; they are local metadata reads and run on a small
thread pool. Ollama has no flag for "this is a reranker" — it calls
``qllama/bge-reranker-v2-m3`` a plain ``completion`` model — so a model without
the ``embedding`` capability is returned claiming nothing rather than guessed at
from its name. That is why the provider declares ``detectable_model_types =
("embedding",)``: the absence of a claim rules a model out as an embedder, but
says nothing about it as a cross-encoder.
"""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor

import httpx

from backend.plugins.provider_types.base import DiscoveredModel, ModelDiscoveryError

log = logging.getLogger(__name__)

# A scan is a foreground, user-initiated action: fail fast rather than leave the
# form spinning on an unreachable host.
_TIMEOUT = httpx.Timeout(20.0, connect=5.0)

# Concurrency for the per-model ``/api/show`` probes. Small enough not to stress
# a laptop-hosted Ollama, large enough that a 30-model catalogue stays snappy.
_SHOW_WORKERS = 8

# The capability string Ollama reports for embedding models, mapped to this
# app's model-type id.
_CAPABILITY_MODEL_TYPES = {"embedding": "embedding"}


def _describe(entry: dict) -> str | None:
    """Human-readable provenance for a catalogue row (never parsed)."""
    details = entry.get("details") or {}
    parts = [
        details.get("family"),
        details.get("parameter_size"),
        details.get("quantization_level"),
    ]
    size = entry.get("size")
    if isinstance(size, (int, float)) and size > 0:
        parts.append(f"{size / 1_000_000_000:.1f} GB")
    return ", ".join(str(p) for p in parts if p) or None


def _capabilities(client: httpx.Client, name: str) -> tuple[str, ...] | None:
    """Model types *name* can serve, per the server's own ``capabilities``.

    ``None`` when the probe fails — that is "the server did not say", which is
    different from the empty tuple's "the server said, and none of them are ours"
    and must not be read as a negative answer. One model's failure never fails
    the whole scan; the catalogue is still useful without that model's tags.
    """
    try:
        response = client.post("api/show", json={"model": name})
        response.raise_for_status()
        capabilities = response.json().get("capabilities") or []
    except Exception:
        log.debug("ollama /api/show failed for %s; capabilities unknown", name)
        return None

    return tuple(
        model_type
        for capability, model_type in _CAPABILITY_MODEL_TYPES.items()
        if capability in capabilities
    )


def list_models(base_url: str) -> list[DiscoveredModel]:
    """Return every model pulled on the Ollama server at *base_url*.

    Sorted by name so the UI list is stable between scans. Raises
    :class:`ModelDiscoveryError` if the catalogue itself cannot be read.
    """
    with httpx.Client(base_url=f"{base_url.rstrip('/')}/", timeout=_TIMEOUT) as client:
        try:
            response = client.get("api/tags")
            response.raise_for_status()
            entries = response.json().get("models") or []
        except httpx.HTTPError as exc:
            raise ModelDiscoveryError(
                f"Could not reach the Ollama server at {base_url}: {exc}"
            ) from exc
        except ValueError as exc:
            raise ModelDiscoveryError(
                f"{base_url} did not answer /api/tags with JSON — is it an Ollama server?"
            ) from exc

        named = [
            (entry, str(entry.get("name") or entry.get("model") or "").strip())
            for entry in entries
            if isinstance(entry, dict)
        ]
        named = [(entry, name) for entry, name in named if name]

        with ThreadPoolExecutor(max_workers=_SHOW_WORKERS) as pool:
            capabilities = list(
                pool.map(lambda item: _capabilities(client, item[1]), named)
            )

    models = [
        DiscoveredModel(
            name=name,
            model_types=caps,
            description=_describe(entry),
        )
        for (entry, name), caps in zip(named, capabilities)
    ]
    return sorted(models, key=lambda m: m.name)
