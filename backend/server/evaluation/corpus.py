"""Corpus identity, canonical document text access, and staleness detection.

Evaluation ground truth is a character range inside a parsed Dataset document.
That is only meaningful against the exact corpus it was annotated on, so this
module answers two questions the rest of the feature depends on:

1. *Which corpus is this?* — ``compute_corpus_fingerprint``, re-exported from
   :mod:`backend.shared.pipeline.corpus_identity` (shared with the preparation
   actor, which stamps the fingerprint when preparation completes).
2. *Do these judgments still point at the text they were annotated on?* —
   :func:`check_judgments`, which is evaluation-specific and lives here.

Why two layers of detection
---------------------------
The corpus fingerprint is a coarse, cheap gate: it changes whenever any
document's text changes, so it catches "the Dataset was re-prepared and is now
different". But it cannot say *which* judgments broke, and it deliberately does
**not** trip when a re-preparation produced byte-identical text — re-running
preparation on an unchanged source must not force pointless re-annotation.

The per-judgment quote hash is the fine-grained check: re-slice the document at
the stored offsets, re-hash, compare. That localises the damage to the affected
judgments and catches the nastiest case of all — offsets that still resolve, but
now designate *different text*. Offsets alone can never detect that, which is
exactly why every judgment stores its quote hash.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Iterable, Optional

from backend.shared.models import CorpusState, EvaluationSet
from backend.shared.pipeline.corpus_identity import (
    compute_corpus_fingerprint,
    hash_text,
    read_document_text,
)
from backend.shared.storage.sql.sql_store import SqlStore

# Re-exported so the evaluation component has one import surface for corpus
# concerns, while the definitions stay in `shared` where the preparation actor
# can also reach them (an actor must not import from backend.server).
__all__ = [
    "JudgmentHealth",
    "check_judgments",
    "compute_corpus_fingerprint",
    "corpus_state",
    "hash_text",
    "read_document_text",
]


def corpus_state(
    evaluation_set: EvaluationSet, current_fingerprint: Optional[str]
) -> CorpusState:
    """Compare a set's pinned corpus against the Dataset's current one.

    Note the fingerprint — not the generation counter — is authoritative. A
    Dataset re-prepared from unchanged sources bumps its generation but produces
    the same fingerprint, and the judgments are still perfectly valid. Treating
    that as stale would make the feature unusable in exactly the situation users
    hit most often (re-running preparation after an unrelated config tweak).
    """
    if not evaluation_set.corpus_fingerprint or not current_fingerprint:
        return CorpusState.UNKNOWN
    if evaluation_set.corpus_fingerprint == current_fingerprint:
        return CorpusState.CURRENT
    return CorpusState.STALE


@dataclass(frozen=True)
class JudgmentHealth:
    """The verdict for one judgment when re-checked against the live corpus."""

    judgment_id: str
    stale: bool
    reason: str = ""
    # What the stored offsets resolve to *now*, so the review UI can show the
    # user the drift instead of just asserting that something broke.
    current_text: str = ""


def check_judgments(store: SqlStore, judgments: Iterable) -> dict[str, JudgmentHealth]:
    """Re-slice each judgment against its document and report which are stale.

    Documents are loaded once and their text cached, since a set's judgments
    usually cluster into a handful of documents.
    """
    text_cache: dict[uuid.UUID, Optional[str]] = {}
    health: dict[str, JudgmentHealth] = {}

    for judgment in judgments:
        judgment_id = str(judgment.id)

        if judgment.document_id not in text_cache:
            document = store.documents.get(judgment.document_id)
            text_cache[judgment.document_id] = (
                read_document_text(document) if document else None
            )
        text = text_cache[judgment.document_id]

        if text is None:
            health[judgment_id] = JudgmentHealth(
                judgment_id=judgment_id,
                stale=True,
                reason="the annotated document no longer exists",
            )
            continue

        if judgment.end_offset > len(text):
            health[judgment_id] = JudgmentHealth(
                judgment_id=judgment_id,
                stale=True,
                reason=(
                    f"document is now shorter ({len(text)} chars) than the "
                    f"annotated span (ends at {judgment.end_offset})"
                ),
            )
            continue

        current = text[judgment.start_offset : judgment.end_offset]
        if hash_text(current) != judgment.quote_hash:
            health[judgment_id] = JudgmentHealth(
                judgment_id=judgment_id,
                stale=True,
                reason="the text at these offsets changed since annotation",
                current_text=current,
            )
            continue

        health[judgment_id] = JudgmentHealth(judgment_id=judgment_id, stale=False)

    return health
