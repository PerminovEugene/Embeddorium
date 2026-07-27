"""Read API over a prepared Dataset's canonical parsed documents.

The annotation UI must never read ``tmp/datasets/{uuid}/parsed`` directly: the
browser has no access to the server filesystem, the layout is an implementation
detail, and — most importantly — offsets calculated in the browser are only
valid if the text the browser saw is byte-identical to the text the backend
considers canonical.

That constraint drives the whole design here:

* ``content`` returns the canonical text as ``read_document_text`` defines it —
  the same string the chunkers indexed and the same one judgment offsets are
  verified against. The API adds no transformation of its own: no whitespace
  collapsing, no Markdown or HTML rendering, no Unicode normalisation. (Note
  the canonical text is already newline-normalised to ``\n`` by the shared text
  reader; the browser must therefore render exactly what it receives and must
  not re-introduce ``\r\n``, or its selection offsets will be one coordinate
  system out.)
* The response reports ``length`` in Python characters, which is what the
  offsets index. The UI must therefore treat the payload as a plain string and
  render it without transformation (the viewer uses a ``<pre>``), so a selection
  offset in the DOM equals a character offset in the canonical text.
* Large documents are served by character range so the browser is never handed
  a multi-megabyte string at once. Ranges are expressed in the same canonical
  offsets, so a windowed view still produces correct absolute offsets.
"""

from __future__ import annotations

import uuid
from enum import StrEnum
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

from backend.server.dependencies import get_sql_store
from backend.shared.pipeline.corpus_identity import (
    compute_corpus_fingerprint,
    read_document_text,
)
from backend.shared.models import CrawlTarget, Document, SourceFetch
from backend.shared.pipeline.source_files import (
    read_source_file,
    resolve_source_file_path,
)
from backend.shared.storage.sql.sql_store import SqlStore

router = APIRouter(prefix="/datasets", tags=["dataset-documents"])

# Cap on a single content response. Beyond this the caller must page with
# start/end, so one enormous parsed document cannot freeze the browser tab.
MAX_CONTENT_CHARS = 200_000


class _CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class DatasetDocumentOut(_CamelModel):
    """Listing entry: stable identity plus enough metadata to pick a document."""

    id: uuid.UUID
    source_url: str
    normalized_url: str | None = None
    final_url: str | None = None
    content_type: str | None = None
    parser_name: str | None = None
    parser_output_format: str | None = None
    text_hash: str | None = None
    language: str = "unknown"
    # Canonical text length in characters — the domain every offset lives in.
    length: int = 0


class DatasetDocumentListOut(_CamelModel):
    items: list[DatasetDocumentOut]
    total: int
    limit: int
    offset: int


class DatasetDocumentContentOut(_CamelModel):
    """A (window of) canonical parsed text.

    ``start``/``end`` are canonical character offsets of the returned slice, so
    a UI showing a window can still compute absolute offsets for a selection.
    """

    id: uuid.UUID
    source_url: str
    content: str
    start: int
    end: int
    length: int
    truncated: bool


class DatasetCorpusOut(_CamelModel):
    """A Dataset's corpus provenance — what an Evaluation Set pins itself to."""

    dataset_id: uuid.UUID
    dataset_name: str
    preparation_status: str
    preparation_generation: int
    corpus_fingerprint: str | None
    document_count: int


class DatasetArtifactOutcome(StrEnum):
    """User-facing result of one source's preparation attempt."""

    PREPARED = "prepared"
    FILTERED_OUT = "filtered_out"
    SKIPPED = "skipped"
    FAILED = "failed"
    IN_PROGRESS = "in_progress"


class DatasetArtifactRefOut(_CamelModel):
    """Stored and resolved paths for one source artifact."""

    kind: Literal["raw", "parsed"]
    path: str
    resolved_path: str


class DatasetSourceArtifactOut(_CamelModel):
    """Preparation result and available artifacts for one file or URL."""

    id: uuid.UUID
    source_url: str
    normalized_url: str
    final_url: str | None = None
    content_type: str | None = None
    status: str
    outcome: DatasetArtifactOutcome
    detail: str | None = None
    document_id: uuid.UUID | None = None
    raw_artifact: DatasetArtifactRefOut | None = None
    parsed_artifact: DatasetArtifactRefOut | None = None


class DatasetSourceArtifactListOut(_CamelModel):
    items: list[DatasetSourceArtifactOut]
    total: int
    limit: int
    offset: int


class DatasetArtifactContentOut(_CamelModel):
    """A window of one raw or parsed source artifact."""

    id: uuid.UUID
    source_url: str
    kind: Literal["raw", "parsed"]
    artifact: DatasetArtifactRefOut
    content: str
    start: int
    end: int
    length: int
    truncated: bool


def _require_dataset(store: SqlStore, dataset_id: uuid.UUID):
    dataset = store.datasets.get(dataset_id)
    if dataset is None:
        raise HTTPException(status_code=404, detail="Dataset not found")
    return dataset


def _to_out(document: Document, *, length: int) -> DatasetDocumentOut:
    return DatasetDocumentOut(
        id=document.id,
        source_url=document.source_url,
        normalized_url=document.normalized_url,
        final_url=document.final_url,
        content_type=document.content_type,
        parser_name=document.parser_name,
        parser_output_format=document.parser_output_format,
        text_hash=document.text_hash,
        language=document.language,
        length=length,
    )


def _artifact_ref(kind: Literal["raw", "parsed"], path: str | None) -> DatasetArtifactRefOut | None:
    if not path:
        return None
    return DatasetArtifactRefOut(
        kind=kind,
        path=path,
        resolved_path=str(resolve_source_file_path(path)),
    )


def _artifact_records(store: SqlStore, target: CrawlTarget):
    """Fetch the raw and parsed provenance rows linked to *target*."""
    if target.id is None:
        raise RuntimeError("Persisted crawl target has no id")
    fetch = store.source_fetches.get_by_crawl_target(target.id)
    document = (
        store.documents.get(target.document_id)
        if target.document_id is not None
        else store.documents.get_by_crawl_target(target.id)
    )
    return fetch, document


def _artifact_outcome(target: CrawlTarget, document: Document | None) -> DatasetArtifactOutcome:
    if document is not None:
        return DatasetArtifactOutcome.PREPARED
    status = str(target.status)
    if status == "skipped" and target.skip_reason == "not_relevant":
        return DatasetArtifactOutcome.FILTERED_OUT
    if status.startswith("skipped"):
        return DatasetArtifactOutcome.SKIPPED
    if status.startswith("failed"):
        return DatasetArtifactOutcome.FAILED
    return DatasetArtifactOutcome.IN_PROGRESS


def _artifact_to_out(
    target: CrawlTarget,
    fetch: SourceFetch | None,
    document: Document | None,
) -> DatasetSourceArtifactOut:
    if target.id is None:
        raise RuntimeError("Persisted crawl target has no id")
    return DatasetSourceArtifactOut(
        id=target.id,
        source_url=target.original_url,
        normalized_url=target.normalized_url,
        final_url=fetch.final_url if fetch else None,
        content_type=fetch.content_type if fetch else None,
        status=str(target.status),
        outcome=_artifact_outcome(target, document),
        detail=target.error or target.skip_reason,
        document_id=document.id if document else target.document_id,
        raw_artifact=_artifact_ref("raw", fetch.raw_content_path if fetch else None),
        parsed_artifact=_artifact_ref("parsed", document.text_path if document else None),
    )


def _require_artifact_target(store: SqlStore, dataset_id: uuid.UUID, target_id: uuid.UUID) -> CrawlTarget:
    target = store.crawl_targets.get(target_id)
    if target is None or target.dataset_id != dataset_id:
        raise HTTPException(status_code=404, detail="Dataset source not found")
    return target


def _window_content(text: str, start: int, end: int | None) -> tuple[str, int, int, bool]:
    length = len(text)
    window_end = length if end is None else min(end, length)
    window_start = min(start, length)
    if window_end < window_start:
        window_end = window_start
    truncated = False
    if window_end - window_start > MAX_CONTENT_CHARS:
        window_end = window_start + MAX_CONTENT_CHARS
        truncated = True
    return text[window_start:window_end], window_start, window_end, truncated


@router.get(
    "/{dataset_id}/source-artifacts",
    response_model=DatasetSourceArtifactListOut,
    response_model_by_alias=True,
)
async def list_dataset_source_artifacts(
    dataset_id: uuid.UUID,
    limit: int = Query(100, ge=1, le=200),
    offset: int = Query(0, ge=0),
    store: SqlStore = Depends(get_sql_store),
) -> DatasetSourceArtifactListOut:
    """List preparation outcomes and raw/parsed paths for Dataset sources."""
    _require_dataset(store, dataset_id)
    total = store.crawl_targets.count_by_dataset(dataset_id)
    targets = store.crawl_targets.list_by_dataset(dataset_id, limit=limit, offset=offset)
    target_ids = [target.id for target in targets if target.id is not None]
    fetches = store.source_fetches.list_by_crawl_targets(target_ids)
    documents = store.documents.list_by_crawl_targets(target_ids)
    return DatasetSourceArtifactListOut(
        items=[
            _artifact_to_out(
                target,
                fetches.get(target.id) if target.id else None,
                documents.get(target.id) if target.id else None,
            )
            for target in targets
        ],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/{dataset_id}/source-artifacts/{target_id}/content",
    response_model=DatasetArtifactContentOut,
    response_model_by_alias=True,
)
async def get_dataset_source_artifact_content(
    dataset_id: uuid.UUID,
    target_id: uuid.UUID,
    kind: Literal["raw", "parsed"] = Query(...),
    start: int = Query(0, ge=0),
    end: int | None = Query(None, ge=0),
    store: SqlStore = Depends(get_sql_store),
) -> DatasetArtifactContentOut:
    """Read raw or canonical parsed source text through its persisted path."""
    _require_dataset(store, dataset_id)
    target = _require_artifact_target(store, dataset_id, target_id)
    fetch, document = _artifact_records(store, target)

    if kind == "raw":
        path = fetch.raw_content_path if fetch else None
        if not path:
            raise HTTPException(status_code=404, detail="Raw artifact not available")
    else:
        path = document.text_path if document else None
        if not path or document is None:
            raise HTTPException(status_code=404, detail="Parsed artifact not available")

    try:
        text = read_source_file(path) if kind == "raw" else read_document_text(document)
    except OSError as exc:
        raise HTTPException(status_code=404, detail=f"{kind.capitalize()} artifact file not found") from exc

    content, window_start, window_end, truncated = _window_content(text, start, end)
    artifact = _artifact_ref(kind, path)
    if artifact is None:
        raise RuntimeError("Artifact path unexpectedly missing")
    return DatasetArtifactContentOut(
        id=target_id,
        source_url=target.original_url,
        kind=kind,
        artifact=artifact,
        content=content,
        start=window_start,
        end=window_end,
        length=len(text),
        truncated=truncated,
    )


@router.get(
    "/{dataset_id}/corpus",
    response_model=DatasetCorpusOut,
    response_model_by_alias=True,
)
async def get_dataset_corpus(dataset_id: uuid.UUID, store: SqlStore = Depends(get_sql_store)) -> DatasetCorpusOut:
    """Current corpus provenance for a Dataset.

    The fingerprint is computed on read rather than cached, so it always
    reflects the documents as they exist now — a cached value that lagged behind
    a re-preparation would defeat the entire staleness mechanism.
    """
    dataset = _require_dataset(store, dataset_id)
    return DatasetCorpusOut(
        dataset_id=dataset_id,
        dataset_name=dataset.name,
        preparation_status=str(dataset.preparation_status),
        preparation_generation=getattr(dataset, "preparation_generation", 0),
        corpus_fingerprint=compute_corpus_fingerprint(store, dataset_id),
        document_count=store.documents.count_by_dataset(dataset_id),
    )


@router.get(
    "/{dataset_id}/documents",
    response_model=DatasetDocumentListOut,
    response_model_by_alias=True,
)
async def list_dataset_documents(
    dataset_id: uuid.UUID,
    q: str = Query("", description="Case-insensitive filter over the source URL."),
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    store: SqlStore = Depends(get_sql_store),
) -> DatasetDocumentListOut:
    """Paginated listing of a Dataset's canonical parsed documents.

    Paginated because a prepared corpus routinely holds thousands of files and
    the annotation workspace must not try to render them all.
    """
    _require_dataset(store, dataset_id)

    if q:
        # Filtering happens over the full corpus, then pages the filtered view —
        # paging first would let a match on page 40 disappear from a search.
        needle = q.lower()
        every = _all_documents(store, dataset_id)
        matched = [d for d in every if needle in (d.source_url or "").lower()]
        total = len(matched)
        page = matched[offset : offset + limit]
    else:
        total = store.documents.count_by_dataset(dataset_id)
        page = store.documents.list_by_dataset(dataset_id, limit=limit, offset=offset)

    return DatasetDocumentListOut(
        items=[_to_out(d, length=len(read_document_text(d))) for d in page],
        total=total,
        limit=limit,
        offset=offset,
    )


def _all_documents(store: SqlStore, dataset_id: uuid.UUID) -> list[Document]:
    documents: list[Document] = []
    offset = 0
    page_size = 500
    while True:
        page = store.documents.list_by_dataset(dataset_id, limit=page_size, offset=offset)
        documents.extend(page)
        if len(page) < page_size:
            return documents
        offset += page_size


@router.get(
    "/{dataset_id}/documents/{document_id}",
    response_model=DatasetDocumentOut,
    response_model_by_alias=True,
)
async def get_dataset_document(
    dataset_id: uuid.UUID,
    document_id: uuid.UUID,
    store: SqlStore = Depends(get_sql_store),
) -> DatasetDocumentOut:
    """Metadata for one canonical document."""
    _require_dataset(store, dataset_id)
    document = store.documents.get(document_id)
    if document is None or document.dataset_id != dataset_id:
        raise HTTPException(status_code=404, detail="Document not found")
    return _to_out(document, length=len(read_document_text(document)))


@router.get(
    "/{dataset_id}/documents/{document_id}/content",
    response_model=DatasetDocumentContentOut,
    response_model_by_alias=True,
)
async def get_dataset_document_content(
    dataset_id: uuid.UUID,
    document_id: uuid.UUID,
    start: int = Query(0, ge=0, description="Canonical start offset, inclusive."),
    end: int | None = Query(None, ge=0, description="Canonical end offset, exclusive."),
    store: SqlStore = Depends(get_sql_store),
) -> DatasetDocumentContentOut:
    """Canonical parsed text, verbatim, optionally windowed by character range.

    The returned ``content`` is a raw slice of the canonical text. It is *not*
    escaped, rendered or re-normalised here — doing any of that would break the
    equivalence between browser selection offsets and canonical offsets that the
    entire annotation workflow rests on. Escaping is the renderer's job at
    display time, and must not change the string's length or indices.
    """
    _require_dataset(store, dataset_id)
    document = store.documents.get(document_id)
    if document is None or document.dataset_id != dataset_id:
        raise HTTPException(status_code=404, detail="Document not found")

    text = read_document_text(document)
    length = len(text)
    content, window_start, window_end, truncated = _window_content(text, start, end)

    return DatasetDocumentContentOut(
        id=document_id,
        source_url=document.source_url,
        content=content,
        start=window_start,
        end=window_end,
        length=length,
        truncated=truncated,
    )
