"""Pure helpers for deriving Qdrant collection names.

A collection holds vectors of exactly one *vector space*: one embedding model at
one dimension. Two models therefore must never share a collection — Qdrant fixes
a collection's dimension at creation time, so reusing the 4096-dim collection of
an 8B model for a 1024-dim model fails the upsert with
``Vector dimension error: expected dim: 4096, got 1024``.

This module used to hardcode ``BASE`` and ``qwen_embed_8b``, which made *every*
model map onto the same name and caused exactly that collision. Nothing is
hardcoded here any more: the base prefix, the dataset name and the model postfix
are all passed in by the caller, which is what makes a name follow the selected
model.

Deliberately free of config, registry and client imports — it is string
manipulation only, so the pipeline-run recorder, the embed launcher and the
dataset reset path can all reproduce the identical name without dragging a
broker or a provider plugin into their import graph.
"""

from __future__ import annotations

import re

# Everything outside this set is folded into "_": model identifiers carry ":",
# "/" and "." (``qwen3-embedding:8b``, ``nomic-ai/nomic-embed-text-v1.5``) which
# make for awkward collection names.
_UNSAFE = re.compile(r"[^0-9A-Za-z-]+")

SEPARATOR = "_"


def sanitize_part(part: str) -> str:
    """Fold *part* into the characters a collection name is built from.

    Runs of unsafe characters collapse to a single separator, and leading or
    trailing separators are trimmed, so ``"qwen3-embedding:8b"`` becomes
    ``"qwen3-embedding_8b"``.
    """
    return _UNSAFE.sub(SEPARATOR, part).strip(SEPARATOR)


def build_model_postfix(
    *,
    provider_type: str,
    model: str | None = None,
    dimension: int | None = None,
) -> str:
    """Build the model-identifying tail of a collection name.

    Args:
        provider_type: The resolved embed-client key (``ollama``/``openai``/
            ``mock``).
        model: The model the provider serves.
        dimension: The vector size the model actually produces, as reported by
            the provider (see ``ModelTypeHandler.embedding_dimension``). This is
            what makes the name track the *vector space* rather than its label:
            ``mock`` is always called ``mock`` whatever its size, and a model
            swapped behind an unchanged name (an Ollama tag re-pulled, a server
            serving several sizes) would otherwise map two vector spaces onto one
            collection. Optional only so a caller with no dimension to hand — a
            legacy name being reconstructed — can still build a postfix.

    Returns:
        A postfix such as ``ollama_qwen3-embedding_d1024`` or ``mock_mock_d4096``.
    """
    parts = [sanitize_part(provider_type)]
    if model:
        parts.append(sanitize_part(model))
    if dimension is not None:
        parts.append(f"d{int(dimension)}")
    return SEPARATOR.join(part for part in parts if part)


def build_collection_prefix(*, base: str, dataset_name: str) -> str:
    """Return the ``<base>_<dataset>_`` prefix every one of a dataset's names shares.

    Used to discover a dataset's collections in Qdrant regardless of which model
    built them — including collections created under the old, model-agnostic
    naming scheme.
    """
    return f"{sanitize_part(base)}{SEPARATOR}{dataset_name}{SEPARATOR}"


def build_collection_name(*, base: str, dataset_name: str, model_postfix: str) -> str:
    """Return the collection name for *dataset_name* indexed by *model_postfix*.

    ``dataset_name`` is used verbatim (only the base and postfix are sanitized)
    so names stay stable for datasets already indexed under the previous scheme.
    """
    prefix = build_collection_prefix(base=base, dataset_name=dataset_name)
    return f"{prefix}{sanitize_part(model_postfix)}"
