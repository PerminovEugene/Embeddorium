"""Discovery/lookup for the two-level provider-type / model-type structure.

Each provider type is a folder under ``backend/plugins/provider_types/<name>/``:
its :class:`ProviderTypeAdapter` lives in ``base.py`` and its
:class:`ModelTypeHandler` capabilities live in ``model_types/*.py``. Discovery
walks the whole package once per process (cached at module level), collects every
concrete adapter and handler, and associates each handler with the provider whose
package contains it — so a provider's ``supported_model_types`` is *derived* from
the handlers it actually ships, never hardcoded.

On top of the ``list``/``get``/``build`` trio this module exposes the helpers the
rest of the app dispatches through instead of hardcoding provider branches. They
now all take the selected ``model_type`` too, because resolution is per model
type: the provider supplies the connection, the model-type handler supplies the
model/capability.

- :func:`validate_provider` — validate a provider's ``(provider_type,
  model_type, config)`` and return the resolved (connection + capability) blob.
- :func:`resolve_embed_target` / :func:`build_embed_client` — turn a
  ``(provider_type, model_type, config)`` triple into a concrete embed
  target/client.
- :func:`resolve_embed_dimension` — the vector size that triple produces, when
  the handler can state it without calling the model.
- :func:`resolve_rerank_target` / :func:`build_rerank_client` — the rerank
  equivalents.
- :func:`discover_models` — scan a provider's server for the models it serves,
  for providers that opt into it.

An unknown ``provider_type`` (or a ``model_type`` the provider does not serve)
raises ``ValueError``: Embeddorium only talks to remote (ollama/openai) and mock
providers, so there is no in-process fallback to silently degrade to.
"""

from __future__ import annotations

import importlib
import inspect
import logging
import pkgutil
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Any

from backend.plugins._fields import FieldSpec
from backend.plugins.provider_types.base import (
    DiscoveredModel,
    ModelTypeHandler,
    ProviderType,
    ProviderTypeAdapter,
    ResolvedEmbedTarget,
    ResolvedRerankTarget,
)

if TYPE_CHECKING:
    from backend.shared.clients.embed_client import EmbedClient
    from backend.shared.clients.rerank_client import RerankClient

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class ModelTypeView:
    """A model type's UI-facing metadata under a provider."""

    model_type: str
    label: str
    fields: list[FieldSpec]


@dataclass(frozen=True)
class ProviderTypeView:
    """A provider type's UI-facing metadata plus the model types it serves.

    ``fields`` are the provider's connection fields; ``model_types`` carries each
    supported capability with its own fields. ``supported_model_types`` is a flat
    view derived from ``model_types`` for the API and :func:`validate_provider`.
    """

    name: str
    label: str
    description: str
    type: ProviderType
    fields: list[FieldSpec]
    model_types: list[ModelTypeView]
    supports_model_discovery: bool = False
    detectable_model_types: tuple[str, ...] = ()

    @property
    def supported_model_types(self) -> tuple[str, ...]:
        return tuple(mt.model_type for mt in self.model_types)


@dataclass(frozen=True)
class _ProviderEntry:
    """Internal registry record: a provider adapter and its handlers."""

    adapter_cls: type[ProviderTypeAdapter]
    handlers: dict[str, type[ModelTypeHandler]]

    def view(self) -> ProviderTypeView:
        cfg = self.adapter_cls.config
        model_types = sorted(
            (
                ModelTypeView(
                    model_type=h.config.model_type,
                    label=h.config.label,
                    fields=list(h.config.fields),
                )
                for h in self.handlers.values()
            ),
            key=lambda v: v.model_type,
        )
        return ProviderTypeView(
            name=cfg.name,
            label=cfg.label,
            description=cfg.description,
            type=cfg.type,
            fields=list(cfg.fields),
            model_types=model_types,
            supports_model_discovery=cfg.supports_model_discovery,
            # A capability the provider claims to detect but ships no handler
            # for could never be scanned for, so it is dropped here too.
            detectable_model_types=tuple(
                mt for mt in cfg.detectable_model_types if mt in self.handlers
            ),
        )


_cache: dict[str, _ProviderEntry] | None = None


def _discover() -> dict[str, _ProviderEntry]:
    """Walk the package and build ``{provider_type: _ProviderEntry}``.

    A provider adapter lives in ``<provider>/base.py``; a model-type handler in
    ``<provider>/model_types/<cap>.py``. A handler is associated with the
    provider whose package (``...<provider>``) is a prefix of the handler's
    module path, so adding a capability is just dropping a module in the
    provider's ``model_types/`` folder.
    """
    import backend.plugins.provider_types as pkg

    # (provider_type name) -> (adapter class, provider package path).
    adapters: dict[str, tuple[type[ProviderTypeAdapter], str]] = {}
    # (handler class, its module name).
    handlers: list[tuple[type[ModelTypeHandler], str]] = []

    for module_info in pkgutil.walk_packages(pkg.__path__, prefix=f"{pkg.__name__}."):
        leaf = module_info.name.rsplit(".", 1)[-1]
        # Underscore-prefixed modules (``_remote``) are framework helpers.
        if leaf.startswith("_"):
            continue
        try:
            module = importlib.import_module(module_info.name)
        except Exception:
            logger.warning(
                "provider-type plugin %s failed to import; skipping",
                module_info.name,
                exc_info=True,
            )
            continue

        for _, obj in inspect.getmembers(module, inspect.isclass):
            if inspect.isabstract(obj):
                continue
            if issubclass(obj, ProviderTypeAdapter) and obj is not ProviderTypeAdapter:
                cfg = getattr(obj, "config", None)
                name = getattr(cfg, "name", None)
                if isinstance(name, str) and name:
                    provider_pkg = module_info.name.rsplit(".", 1)[0]
                    adapters[name] = (obj, provider_pkg)
            elif issubclass(obj, ModelTypeHandler) and obj is not ModelTypeHandler:
                cfg = getattr(obj, "config", None)
                model_type = getattr(cfg, "model_type", None)
                if isinstance(model_type, str) and model_type:
                    handlers.append((obj, obj.__module__))

    registry: dict[str, _ProviderEntry] = {
        name: _ProviderEntry(adapter_cls=cls, handlers={})
        for name, (cls, _) in adapters.items()
    }
    for handler_cls, handler_module in handlers:
        for name, (_, provider_pkg) in adapters.items():
            if handler_module.startswith(f"{provider_pkg}."):
                model_type = handler_cls.config.model_type
                existing = registry[name].handlers.get(model_type)
                if existing is not None and existing is not handler_cls:
                    logger.warning(
                        "model type %r for provider %r registered by both %s and %s; keeping the first discovered",
                        model_type,
                        name,
                        existing.__module__,
                        handler_cls.__module__,
                    )
                    break
                registry[name].handlers[model_type] = handler_cls
                break

    return registry


def _registry() -> dict[str, _ProviderEntry]:
    global _cache
    if _cache is None:
        _cache = _discover()
    return _cache


def _entry(name: str) -> _ProviderEntry:
    try:
        return _registry()[name]
    except KeyError:
        raise ValueError(f"Unknown provider type: {name!r}") from None


def list_provider_type_configs() -> list[ProviderTypeView]:
    """Return every discovered provider's UI-facing view, sorted by name."""
    return sorted(
        (entry.view() for entry in _registry().values()),
        key=lambda v: v.name,
    )


def get_provider_type_class(name: str) -> type[ProviderTypeAdapter]:
    """Return the provider adapter registered as *name* (``ValueError`` if unknown)."""
    return _entry(name).adapter_cls


def build_provider_type(
    name: str, values: dict[str, Any] | None = None
) -> ProviderTypeAdapter:
    """Instantiate the provider adapter registered as *name* with *values*."""
    return _entry(name).adapter_cls(values)


def resolve_config(name: str, values: dict[str, Any] | None) -> dict[str, Any]:
    """Resolve *values* against provider *name*'s connection field defaults.

    Connection-only: the capability (model-type) fields are resolved by
    :func:`validate_provider`, which also validates the selected capability.
    """
    return build_provider_type(name, values).resolved_config()


def _handler_cls(name: str, model_type: str) -> type[ModelTypeHandler]:
    entry = _entry(name)
    try:
        return entry.handlers[model_type]
    except KeyError:
        raise ValueError(
            f"Provider type {name!r} does not support model type {model_type!r}"
        ) from None


def _build_handler(
    name: str, model_type: str, values: dict[str, Any] | None
) -> ModelTypeHandler:
    """Build the model-type handler with the provider's resolved connection."""
    adapter = _entry(name).adapter_cls(values)
    handler_cls = _handler_cls(name, model_type)
    return handler_cls(values, adapter.resolve_connection())


def validate_provider(
    name: str,
    model_type: str,
    values: dict[str, Any] | None,
) -> dict[str, Any]:
    """Validate a provider type, capability, and config in one operation.

    Resolves the flat ``config`` against the union of the provider's connection
    fields and the selected model-type handler's fields. Raises ``ValueError``
    for an unknown provider type or an unsupported capability.
    """
    adapter = _entry(name).adapter_cls(values)
    handler = _build_handler(name, model_type, values)
    return {**adapter.resolved_config(), **handler.resolved_config()}


def discover_models(
    provider_type: str, values: dict[str, Any] | None
) -> list[DiscoveredModel]:
    """Scan the server described by *values* for the models it is serving.

    Connection-level, so it takes no ``model_type``: one catalogue covers every
    capability, and each result carries the capabilities its server claims. Those
    claims are filtered down to the model types this provider actually ships a
    handler for, so the UI can never suggest a combination the provider could not
    then be saved as. A model whose capabilities are *unknown* (``None``) passes
    through untouched — there is nothing to filter, and narrowing it to ``()``
    would turn "did not say" into "said no".

    Raises ``ValueError`` for an unknown provider type or one that does not
    support discovery, and
    :class:`~backend.plugins.provider_types.base.ModelDiscoveryError` when the
    provider's server cannot be reached.
    """
    entry = _entry(provider_type)
    if not entry.adapter_cls.config.supports_model_discovery:
        raise ValueError(
            f"Provider type {provider_type!r} does not support model discovery"
        )

    served = set(entry.handlers)
    return [
        model
        if model.model_types is None
        else replace(
            model,
            model_types=tuple(mt for mt in model.model_types if mt in served),
        )
        for model in entry.adapter_cls(values).discover_models()
    ]


def resolve_embed_target(
    provider_type: str, model_type: str, values: dict[str, Any] | None
) -> ResolvedEmbedTarget:
    """Resolve a ``(provider_type, model_type, config)`` triple into an embed target."""
    return _build_handler(provider_type, model_type, values).resolve()


def resolve_embed_dimension(
    provider_type: str, model_type: str, values: dict[str, Any] | None
) -> int:
    """The vector size a ``(provider_type, model_type, config)`` triple produces.

    Delegates to the model-type handler, which owns its own dimension and takes
    it from the model itself (see :meth:`ModelTypeHandler.embedding_dimension`).
    Used at run-creation time to name the collection, so a run whose vector size
    differs gets its own collection instead of colliding with an existing one.

    Raises ``ValueError`` for an unknown provider type or unsupported model type,
    and propagates the client's own error when a remote provider cannot be
    reached — a dimension is never guessed.
    """
    return _build_handler(provider_type, model_type, values).embedding_dimension()


def build_embed_client(
    provider_type: str, model_type: str, values: dict[str, Any] | None
) -> EmbedClient:
    """Build the embed client for a ``(provider_type, model_type, config)`` triple.

    The single factory every embed path (the embed_chunks actor, compare and
    search) goes through instead of its own ``if provider == ...`` switch: it
    resolves the provider's connection, hands it to the selected model-type
    handler, and asks the handler to build its client (importing its heavy
    backend lazily inside that call).
    """
    return _build_handler(provider_type, model_type, values).build_embed_client()


def resolve_rerank_target(
    provider_type: str, model_type: str, values: dict[str, Any] | None
) -> ResolvedRerankTarget:
    """Resolve a ``(provider_type, model_type, config)`` triple into a rerank target.

    The reranking mirror of :func:`resolve_embed_target`. A model type that does
    not implement :meth:`ModelTypeHandler.resolve_rerank` raises rather than
    silently degrading.
    """
    return _build_handler(provider_type, model_type, values).resolve_rerank()


def build_rerank_client(
    provider_type: str, model_type: str, values: dict[str, Any] | None
) -> RerankClient:
    """Build the rerank client for a ``(provider_type, model_type, config)`` triple.

    The reranking mirror of :func:`build_embed_client`, and the single factory
    the search path goes through: the handler that serves the ``cross-encoder``
    capability owns how its client is built (importing it lazily inside that
    call), so no caller dispatches on the resolved target's ``provider`` key.
    """
    return _build_handler(provider_type, model_type, values).build_rerank_client()
