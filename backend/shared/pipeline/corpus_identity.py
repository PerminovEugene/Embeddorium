"""Corpus identity for a prepared Dataset: canonical text access and fingerprint.

This lives in ``shared`` rather than under the evaluation component because both
sides of the contract need it: the preparation actor *writes* a Dataset's
fingerprint when it finishes, and the evaluation service *reads* it to detect
that ground truth was annotated against different text. An actor must not import
from ``backend.server``, so the shared definition is the only way both can agree
on what "the same corpus" means.
"""

from __future__ import annotations

import hashlib
import uuid

from backend.shared.models import Document
from backend.shared.pipeline.source_files import read_source_file


def hash_text(text: str) -> str:
    """sha256 of *text*, UTF-8 encoded.

    One hashing convention for both the corpus fingerprint and the per-judgment
    quote hash, so the two can never disagree about what "unchanged" means.
    """
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def read_document_text(document: Document) -> str:
    """The canonical parsed text of *document*.

    **This function defines the canonical coordinate system.** Every offset in
    the feature — chunk offsets written by the chunkers, judgment offsets
    calculated in the browser, the slices used to verify a quote hash — indexes
    into the string this returns. Correctness comes from every consumer reading
    through here, not from the string matching the file's bytes.

    That distinction is not academic. ``read_source_file`` opens in text mode,
    so Python's universal-newline handling turns a stored ``\\r\\n`` into a
    single ``\\n``: a CRLF file is two characters shorter per line here than on
    disk. Because the chunkers, this module and the document-content API all go
    through this same path, they agree exactly, and offsets are valid. A caller
    that read the raw bytes itself — or a viewer that re-introduced ``\\r\\n``
    before measuring a selection — would silently be one coordinate system out.

    So: do not add normalisation here (whitespace collapsing, Unicode folding),
    and do not bypass this function to read a document's text.
    """
    if not document.text_path:
        return ""
    return read_source_file(document.text_path)


def all_dataset_documents(store, dataset_id: uuid.UUID) -> list[Document]:
    """Every canonical document in a Dataset, paged through the repository."""
    documents: list[Document] = []
    offset = 0
    page_size = 500
    while True:
        page = store.documents.list_by_dataset(
            dataset_id, limit=page_size, offset=offset
        )
        documents.extend(page)
        if len(page) < page_size:
            return documents
        offset += page_size


def compute_corpus_fingerprint(store, dataset_id: uuid.UUID) -> str:
    """A stable fingerprint of a Dataset's prepared corpus.

    sha256 over the sorted ``document_id:text_hash`` pairs. Sorting makes it
    independent of row order; including the document id makes it sensitive to
    documents being added or removed, not only edited.

    Documents lacking a stored ``text_hash`` are hashed on the fly rather than
    skipped — skipping would make two genuinely different corpora fingerprint
    identically, which is the one failure mode this function must never have.
    """
    parts: list[str] = []
    for document in sorted(
        all_dataset_documents(store, dataset_id), key=lambda d: str(d.id)
    ):
        text_hash = document.text_hash or hash_text(read_document_text(document))
        parts.append(f"{document.id}:{text_hash}")
    return hash_text("\n".join(parts))
