"""Stage-based search pipeline configuration.

The ``/search`` request carries an untyped ``configuration`` dict. This module
turns it into a validated, explicit **pipeline** of sequential stages —
retrieval -> fusion -> reranking -> output — replacing the old flat bag of
``searchMethod``/``topK``/``useReranking``/``rerankerTopK`` knobs where it was
impossible to tell which "Top K" governed which stage.

Two wire shapes are accepted:

* **New shape** — a nested ``{retrieval, fusion, reranking, output}`` object.
* **Legacy flat shape** — the pre-refactor ``searchMethod``/``topK``/... keys.
  :func:`_migrate_legacy` maps them onto the nested model with documented,
  non-silent rules so previously-saved UI configs and history keep working
  (see :func:`_migrate_legacy`).

Structural validation (positive limits, cross-stage caps) lives here and raises
:class:`SearchConfigError` — a plain ``ValueError`` the orchestrator converts to
an HTTP 400 with an actionable message. Reranker *provider* availability is
resolved by the orchestrator (it needs the SQL store), mirroring how
``service/reranker.py`` already validates the selection.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from pydantic.alias_generators import to_camel

from backend.server.search.service.params import (
    DEFAULT_TOP_K,
    parse_reranker_top_k,
    parse_strategy,
    parse_top_k,
)

# Fusion strategy ids. Kept here (not only in the fusion package) so config
# validation can reject unknown strategies without importing the algorithms.
FusionStrategy = Literal["rrf", "dbsf", "weighted", "union"]
RetrievalMode = Literal["vector", "keyword", "hybrid"]
Normalization = Literal["minmax", "zscore"]

# Standard RRF rank constant (Cormack et al., 2009). Mirrors fusion/rrf.RRF_K;
# used as the default when the caller does not specify one.
DEFAULT_RANK_CONSTANT = 60


class SearchConfigError(ValueError):
    """Invalid pipeline configuration. The orchestrator maps this to HTTP 400."""


class _CamelConfig(BaseModel):
    """Base: camelCase on the wire, snake_case in Python, tolerant of extras."""

    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="ignore",
    )


class VectorRetriever(_CamelConfig):
    # How many dense (vector) candidates this retriever contributes before
    # fusion. Never the final result count.
    candidate_limit: int = Field(default=DEFAULT_TOP_K, ge=1)


class KeywordRetriever(_CamelConfig):
    # How many lexical (BM25) candidates this retriever contributes before
    # fusion. Never the final result count.
    candidate_limit: int = Field(default=DEFAULT_TOP_K, ge=1)


class RetrievalConfig(_CamelConfig):
    mode: RetrievalMode = "vector"
    vector: VectorRetriever = Field(default_factory=VectorRetriever)
    keyword: KeywordRetriever = Field(default_factory=KeywordRetriever)


class FusionParameters(_CamelConfig):
    # RRF: the rank constant (dampens lower ranks). Deliberately not called "K"
    # so it is never confused with a candidate/result limit.
    rank_constant: int = Field(default=DEFAULT_RANK_CONSTANT, ge=1)
    # Weighted score fusion: per-retriever weights (normalised to sum 1 before
    # use — the one value the pipeline rewrites, surfaced in the UI) plus the
    # score-normalisation strategy applied before weighting.
    vector_weight: float = Field(default=0.5, ge=0.0)
    keyword_weight: float = Field(default=0.5, ge=0.0)
    normalization: Normalization = "minmax"


class FusionConfig(_CamelConfig):
    strategy: FusionStrategy = "rrf"
    # Maximum number of fused candidates passed to the next stage — an upper
    # bound, not the final result count. Fewer unique candidates are handled
    # safely (the fused pool is simply shorter).
    candidate_limit: int = Field(default=DEFAULT_TOP_K, ge=1)
    parameters: FusionParameters = Field(default_factory=FusionParameters)


class RerankingConfig(_CamelConfig):
    enabled: bool = False
    # A configured cross-encoder provider id; required when enabled. Its
    # availability is resolved by the orchestrator against the SQL store.
    provider_id: str | None = None


class OutputConfig(_CamelConfig):
    # The number of results the *whole* search operation returns.
    result_limit: int = Field(default=DEFAULT_TOP_K, ge=1)


class SearchPipelineConfig(_CamelConfig):
    retrieval: RetrievalConfig = Field(default_factory=RetrievalConfig)
    fusion: FusionConfig = Field(default_factory=FusionConfig)
    reranking: RerankingConfig = Field(default_factory=RerankingConfig)
    output: OutputConfig = Field(default_factory=OutputConfig)

    # ---- derived counts (never persisted; always recomputed) -------------- #

    def retrieval_input_limit(self) -> int:
        """Upper bound on candidates flowing out of the retrieval stage.

        For hybrid this is the sum of both retrievers (the max size of the
        deduplicated union); for a single-retriever mode it is that retriever's
        own candidate limit.
        """
        mode = self.retrieval.mode
        if mode == "hybrid":
            return (
                self.retrieval.vector.candidate_limit
                + self.retrieval.keyword.candidate_limit
            )
        if mode == "keyword":
            return self.retrieval.keyword.candidate_limit
        return self.retrieval.vector.candidate_limit

    def fused_pool_limit(self) -> int:
        """Candidates leaving the fusion stage (or retrieval, for non-hybrid)."""
        if self.retrieval.mode == "hybrid":
            return min(self.fusion.candidate_limit, self.retrieval_input_limit())
        return self.retrieval_input_limit()

    def final_stage_input_limit(self) -> int:
        """Candidates entering the final (output) stage.

        With reranking on, that is the reranker's input pool (the fused pool for
        hybrid, else the retriever's candidates). With reranking off it is the
        same pool truncated directly.
        """
        return self.fused_pool_limit()


def parse_config(configuration: dict) -> SearchPipelineConfig:
    """Parse ``request.configuration`` into a validated pipeline config.

    Accepts both the nested new shape (``retrieval`` key present) and the legacy
    flat shape, migrating the latter. Raises :class:`SearchConfigError` on a
    structurally invalid config.
    """
    if not isinstance(configuration, dict):
        raise SearchConfigError("configuration must be an object")

    raw = (
        configuration
        if _is_new_shape(configuration)
        else _migrate_legacy(configuration)
    )
    try:
        cfg = SearchPipelineConfig.model_validate(raw)
    except ValidationError as exc:
        raise SearchConfigError(_first_error(exc)) from exc

    validate_config(cfg)
    return cfg


def _is_new_shape(configuration: dict) -> bool:
    """A nested config is identified by any stage key; legacy configs never have
    them (they use ``searchMethod``/``topK``)."""
    return any(
        key in configuration
        for key in ("retrieval", "fusion", "reranking", "output")
    )


def _migrate_legacy(configuration: dict) -> dict:
    """Map the pre-refactor flat config onto the nested model.

    Documented rules (no silent/ambiguous rewrites):

    * ``semantic``/``embedding`` -> retrieval.mode=vector, the vector
      candidateLimit and output.resultLimit both take the old ``topK``.
    * ``keyword`` -> retrieval.mode=keyword, keyword candidateLimit and
      output.resultLimit both take ``topK``.
    * ``hybrid`` -> retrieval.mode=hybrid, both retrievers take ``topK``,
      fusion.strategy=rrf with the standard rankConstant and fusion
      candidateLimit=``topK``. When ``useReranking`` was set, reranking is
      enabled with the old provider and output.resultLimit takes
      ``rerankerTopK``; otherwise output.resultLimit takes ``topK``.
    """
    if configuration.get("topK") not in (None, ""):
        if parse_top_k(configuration.get("topK")) is None:
            raise SearchConfigError("topK must be a positive integer")
    top_k = parse_top_k(configuration.get("topK")) or DEFAULT_TOP_K

    strategy = parse_strategy(configuration.get("searchMethod"))
    if strategy is None:
        raise SearchConfigError(
            "Unknown search strategy; expected one of semantic, keyword, hybrid"
        )

    if strategy == "semantic":
        return {
            "retrieval": {"mode": "vector", "vector": {"candidateLimit": top_k}},
            "output": {"resultLimit": top_k},
        }
    if strategy == "keyword":
        return {
            "retrieval": {"mode": "keyword", "keyword": {"candidateLimit": top_k}},
            "output": {"resultLimit": top_k},
        }

    # hybrid
    result_limit = top_k
    reranking: dict = {"enabled": False}
    if configuration.get("useReranking"):
        provider_id = configuration.get("rerankerProviderId")
        if not provider_id:
            raise SearchConfigError(
                "rerankerProviderId is required when useReranking is true"
            )
        reranker_top_k = parse_reranker_top_k(configuration.get("rerankerTopK"))
        if reranker_top_k is None:
            raise SearchConfigError(
                "rerankerTopK must be a positive integer when useReranking is true"
            )
        reranking = {"enabled": True, "providerId": provider_id}
        result_limit = reranker_top_k

    return {
        "retrieval": {
            "mode": "hybrid",
            "vector": {"candidateLimit": top_k},
            "keyword": {"candidateLimit": top_k},
        },
        "fusion": {
            "strategy": "rrf",
            "candidateLimit": top_k,
            "parameters": {"rankConstant": DEFAULT_RANK_CONSTANT},
        },
        "reranking": reranking,
        "output": {"resultLimit": result_limit},
    }


def validate_config(cfg: SearchPipelineConfig) -> None:
    """Cross-stage validation. Raises :class:`SearchConfigError` on any breach.

    Field-level checks (positive integers) are enforced by the models; this adds
    the relationships between stages. Limits are *upper bounds*: the backend
    still returns fewer results safely when fewer unique candidates exist.
    """
    if cfg.retrieval.mode == "hybrid":
        pool = cfg.retrieval_input_limit()
        if cfg.fusion.candidate_limit > pool:
            raise SearchConfigError(
                "Fusion candidate pool size "
                f"({cfg.fusion.candidate_limit}) cannot exceed the combined "
                f"retriever candidates ({pool})."
            )
        if cfg.fusion.strategy == "weighted":
            weights = cfg.fusion.parameters
            if weights.vector_weight + weights.keyword_weight <= 0:
                raise SearchConfigError(
                    "Weighted fusion needs at least one non-zero weight."
                )

    final_input = cfg.final_stage_input_limit()
    if cfg.output.result_limit > final_input:
        raise SearchConfigError(
            f"Final results ({cfg.output.result_limit}) cannot exceed the "
            f"candidates entering the final stage ({final_input})."
        )

    if cfg.reranking.enabled and not cfg.reranking.provider_id:
        raise SearchConfigError(
            "Reranking is enabled but no reranker provider is selected."
        )


def _first_error(exc: ValidationError) -> str:
    """A single actionable message from a pydantic validation error."""
    errors = exc.errors()
    if not errors:
        return "Invalid search configuration"
    err = errors[0]
    loc = ".".join(str(p) for p in err.get("loc", ()))
    msg = err.get("msg", "invalid value")
    return f"{loc}: {msg}" if loc else msg
