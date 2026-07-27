"""Stage-based search pipeline configuration — the typed shape of a search.

A search's behaviour is a **pipeline** of sequential stages — retrieval ->
fusion -> reranking -> output — replacing the old flat bag of
``searchMethod``/``topK``/``useReranking``/``rerankerTopK`` knobs where it was
impossible to tell which "Top K" governed which stage.

This lives in ``shared`` rather than under ``server/search`` because
:class:`~backend.shared.models.search.Search` stores an instance of it: a
persisted execution's configuration is domain data, not request plumbing. The
server-side modules ``search/service/config.py`` and ``search/service/params.py``
re-export from here, so existing imports keep working.

Three wire/storage shapes are accepted by :func:`parse_config`:

* **Nested** — a ``{retrieval, fusion, reranking, output}`` object.
* **Legacy flat camelCase** — the pre-refactor ``searchMethod``/``topK`` keys
  sent by older UI builds.
* **Legacy flat snake_case** — ``search_method``/``top_n``, the shape written
  into ``searches.search_config`` before this refactor.

:func:`_migrate_legacy` maps the flat shapes onto the nested model with
documented, non-silent rules. Structural validation raises
:class:`SearchConfigError` — a plain ``ValueError`` the orchestrator converts to
an HTTP 400 with an actionable message. Reranker *provider* availability is
resolved by the orchestrator (it needs the SQL store), mirroring how
``service/reranker.py`` already validates the selection.
"""

from __future__ import annotations

import logging
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from pydantic.alias_generators import to_camel

DEFAULT_TOP_K = 10

# Retrieval strategies accepted on the request. ``embedding`` is a legacy alias
# for ``semantic`` kept so previously-persisted/UI configs keep working; it is
# normalised to ``semantic`` before use.
_STRATEGY_ALIASES = {"embedding": "semantic"}
_VALID_STRATEGIES = {"semantic", "keyword", "hybrid"}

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


# --------------------------------------------------------------------------- #
# Request-parameter parsing (legacy flat shape)
# --------------------------------------------------------------------------- #


def parse_top_k(value) -> int | None:
    """Coerce the request's ``topK`` to a positive int.

    Missing/empty falls back to ``DEFAULT_TOP_K``; anything that isn't a
    positive integer yields ``None`` so the caller can reject the request.
    """
    if value is None or value == "":
        return DEFAULT_TOP_K
    try:
        top_k = int(value)
    except (TypeError, ValueError):
        return None
    # int() truncates floats; only accept values with no fractional part
    # (JSON may deliver a whole number as e.g. 10.0).
    if top_k != float(value):
        return None
    return top_k if top_k >= 1 else None


def parse_reranker_top_k(value) -> int | None:
    """Coerce the request's ``rerankerTopK`` to a positive int.

    Unlike :func:`parse_top_k` there is no default: reranking is opt-in, so when
    ``useReranking`` is set the count must be given explicitly. Missing/empty or
    a non-positive-integer value yields ``None`` so the caller can reject the
    request.
    """
    if value is None or value == "":
        return None
    try:
        top_k = int(value)
    except (TypeError, ValueError):
        return None
    # int() truncates floats; only accept whole numbers (JSON may send 5.0).
    if top_k != float(value):
        return None
    return top_k if top_k >= 1 else None


def parse_strategy(value) -> str | None:
    """Normalise the request's ``searchMethod`` to a known strategy name.

    Missing/empty falls back to ``"semantic"`` (the legacy behaviour). The
    legacy ``"embedding"`` alias maps to ``"semantic"``. Anything else that
    isn't one of ``semantic``/``keyword``/``hybrid`` yields ``None`` so the
    caller can reject the request.
    """
    if value is None or value == "":
        return "semantic"
    if not isinstance(value, str):
        return None
    normalized = _STRATEGY_ALIASES.get(value.lower().strip(), value.lower().strip())
    return normalized if normalized in _VALID_STRATEGIES else None


# --------------------------------------------------------------------------- #
# Stage models
# --------------------------------------------------------------------------- #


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

    # ---- summary accessors ------------------------------------------------ #
    #
    # These replace the ``search_method``/``top_n`` keys that used to be mirrored
    # flat into the persisted JSONB alongside the nested config. Deriving them
    # keeps one source of truth: a stored config can no longer disagree with
    # itself about which mode ran or how many results came back.

    @property
    def search_method(self) -> str:
        """The retrieval mode, as history summaries label it."""
        return self.retrieval.mode

    @property
    def top_k(self) -> int:
        """The number of results the whole operation returns."""
        return self.output.result_limit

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


# --------------------------------------------------------------------------- #
# Parsing
# --------------------------------------------------------------------------- #


def parse_config(configuration: dict) -> SearchPipelineConfig:
    """Parse a request/stored ``configuration`` into a validated pipeline config.

    Accepts the nested shape and both legacy flat shapes, migrating the latter.
    Raises :class:`SearchConfigError` on a structurally invalid config.
    """
    if not isinstance(configuration, dict):
        raise SearchConfigError("configuration must be an object")

    raw = (
        configuration if _is_new_shape(configuration) else _migrate_legacy(configuration)
    )
    try:
        cfg = SearchPipelineConfig.model_validate(raw)
    except ValidationError as exc:
        raise SearchConfigError(_first_error(exc)) from exc

    validate_config(cfg)
    return cfg


def coerce_config(configuration) -> SearchPipelineConfig:
    """Best-effort read-path parse of a *persisted* config. Never raises.

    History and comparison must keep rendering even for rows written by an
    older build (or hand-edited into an impossible state). A row that cannot be
    understood degrades to defaults with a warning rather than taking down the
    whole history listing — losing one row's parameters is recoverable, losing
    the page is not.

    Use :func:`parse_config` for anything a user is about to *execute*, where a
    bad config must surface as a 400 instead of silently running something else.
    """
    if isinstance(configuration, SearchPipelineConfig):
        return configuration
    if not configuration:
        return SearchPipelineConfig()
    try:
        return parse_config(dict(configuration))
    except (SearchConfigError, TypeError, ValueError):
        logging.warning(
            "Unreadable stored search_config; falling back to defaults: %r",
            configuration,
        )
        return SearchPipelineConfig()


def _is_new_shape(configuration: dict) -> bool:
    """A nested config is identified by any stage key; legacy configs never have
    them (they use ``searchMethod``/``topK``)."""
    return any(
        key in configuration for key in ("retrieval", "fusion", "reranking", "output")
    )


def _legacy_get(configuration: dict, camel: str, snake: str):
    """Read a legacy flat key under either spelling.

    Requests from older UI builds used camelCase (``topK``); rows persisted by
    older builds of ``_persist_search`` used snake_case (``top_n``). Both are
    the same legacy shape, so both are understood here rather than in two
    parallel migration paths.
    """
    value = configuration.get(camel)
    return configuration.get(snake) if value in (None, "") else value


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
    raw_top_k = _legacy_get(configuration, "topK", "top_n")
    if raw_top_k not in (None, ""):
        if parse_top_k(raw_top_k) is None:
            raise SearchConfigError("topK must be a positive integer")
    top_k = parse_top_k(raw_top_k) or DEFAULT_TOP_K

    strategy = parse_strategy(_legacy_get(configuration, "searchMethod", "search_method"))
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
    if _legacy_get(configuration, "useReranking", "use_reranking"):
        provider_id = _legacy_get(
            configuration, "rerankerProviderId", "reranker_provider_id"
        )
        if not provider_id:
            raise SearchConfigError(
                "rerankerProviderId is required when useReranking is true"
            )
        reranker_top_k = parse_reranker_top_k(
            _legacy_get(configuration, "rerankerTopK", "reranker_top_k")
        )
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
