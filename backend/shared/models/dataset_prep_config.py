"""Dataset-owned source-preparation configuration.

The Dataset is the reusable corpus boundary and owns everything about turning
sources into canonical parsed documents: validation, fetching, filtering,
parsing, and discovered-link processing. This module groups those per-actor
settings into a single :class:`DatasetPreparationConfig` snapshot persisted on
the Dataset.

The settings classes themselves are reused from ``pipeline_run`` (they predate
the dataset/pipeline split); grouping them here — rather than in
``PipelineActorConfigs`` — is what makes the ownership explicit: a pipeline's
config carries only chunk/embed/vector/index concerns, never fetch/parse/crawl
ones. Changing anything here invalidates the prepared corpus (see
``DatasetPreparationStatus``); changing a pipeline's config never does.
"""

from __future__ import annotations

from pydantic import BaseModel, Field


class ValidateSourceSettings(BaseModel):
    """Settings consumed by the ``validate_source`` actor (both strategies).

    ``normalize_urls`` toggles URL normalization before dedup (web strategy
    only — local file paths are always resolved to their absolute form);
    ``dedup`` toggles the already-queued gate for both strategies.
    """

    normalize_urls: bool = True
    dedup: bool = True


class FetchSourceSettings(BaseModel):
    """Settings consumed by the merged ``fetch_source`` actor.

    Web strategy: ``verify_tls`` toggles TLS verification; ``timeout_seconds``
    is the read timeout; ``allowed_content_types`` is an optional
    comma-separated allowlist that further restricts the
    parser-registry-supported types. Empty means "no extra restriction" — the
    parser registry alone decides what is supported.

    Local files have no actor-level fetch settings; folder seeds always
    enumerate XML files before the fetch actor runs.
    """

    verify_tls: bool = True
    timeout_seconds: int = 30
    allowed_content_types: str = ""


class ParseSourceSettings(BaseModel):
    """Settings consumed by the ``parse_source`` actor.

    ``parser`` forces a specific parser instead of selecting one by content
    type. ``"auto"`` keeps the content-type-driven default.
    """

    parser: str = "auto"


class FilterDocumentsSettings(BaseModel):
    """Settings consumed by the ``filter_documents`` actor.

    ``enabled`` toggles the relevance gate (when off, every document passes
    through regardless of the keyword lists).

    Two independent comma-separated keyword lists refine relevance when the
    gate is enabled:

    - ``keywords`` — the *include* list (storage key kept as ``keywords`` for
      backward compatibility with runs stored before the exclude list existed).
      An empty include list means no include restriction. Otherwise a document
      must match at least one include keyword in its title (or body when the
      title is absent) to pass the include gate.
    - ``exclude_keywords`` — the *exclude* list. If any exclude keyword matches
      the title *or* the body, the document is dropped. Exclude wins over
      include.

    Final decision: relevant iff the include gate passes AND no exclude keyword
    matches.
    """

    enabled: bool = True
    keywords: str = ""
    exclude_keywords: str = ""


class ScheduleDiscoveredLinksSettings(BaseModel):
    """Settings consumed by the ``schedule_discovered_links`` actor.

    This is the single source of truth for crawl scope (there are no
    dataset-level crawl fields). ``follow_child_links`` gates whether discovered
    links are scheduled back to the frontier at all. ``max_depth`` limits child
    scheduling using the root target as depth zero. ``follow_cross_domain`` is
    stored but is not yet enforced; web validation remains same-origin.
    """

    follow_child_links: bool = True
    follow_cross_domain: bool = False
    max_depth: int = 3


class DatasetPreparationConfig(BaseModel):
    """Per-actor configuration for a Dataset's source-preparation run.

    Every field is optional with a sensible default so a Dataset created before
    a given knob existed (or one that never exercises a given chain) still
    validates and reads defaults. All of these settings feed the preparation
    workflow only; none of them affect chunking, embeddings, or the vector
    index.
    """

    validate_source: ValidateSourceSettings = Field(
        default_factory=ValidateSourceSettings
    )
    fetch_source: FetchSourceSettings = Field(default_factory=FetchSourceSettings)
    parse_source: ParseSourceSettings = Field(default_factory=ParseSourceSettings)
    filter_documents: FilterDocumentsSettings = Field(
        default_factory=FilterDocumentsSettings
    )
    schedule_discovered_links: ScheduleDiscoveredLinksSettings = Field(
        default_factory=ScheduleDiscoveredLinksSettings
    )
