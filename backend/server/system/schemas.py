"""camelCase API schemas for the ``/system`` endpoints."""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from backend.server.system.maintenance import StoreWipe, WipeReport


class _CamelModel(BaseModel):
    """Base for API schemas: camelCase on the wire, snake_case in Python."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class SystemResetIn(_CamelModel):
    """Request body for ``POST /system/reset``.

    The flag exists because the endpoint is unauthenticated and irreversible: a
    stray POST — a retried request, a probe, a mistyped path — must not be able
    to empty someone's workspace. The UI sets it from its confirmation dialog.
    """

    confirm: bool = False


class StoreWipeOut(_CamelModel):
    """What one backing store gave up."""

    # Rows, collections, messages or paths, depending on the store.
    removed: int
    # What was cleared, for the user to check against what they expected.
    names: list[str] = Field(default_factory=list)
    # Set instead when this store could not be reached; the others still ran.
    error: str | None = None


class SystemResetOut(_CamelModel):
    """Per-store outcome of one reset."""

    postgres: StoreWipeOut
    qdrant: StoreWipeOut
    rabbitmq: StoreWipeOut
    files: StoreWipeOut
    # Flattened store failures, so the UI can surface them without inspecting
    # each store in turn.
    errors: list[str] = Field(default_factory=list)


def _store_to_out(store: StoreWipe) -> StoreWipeOut:
    return StoreWipeOut(removed=store.removed, names=store.names, error=store.error)


def report_to_out(report: WipeReport) -> SystemResetOut:
    return SystemResetOut(
        postgres=_store_to_out(report.postgres),
        qdrant=_store_to_out(report.qdrant),
        rabbitmq=_store_to_out(report.rabbitmq),
        files=_store_to_out(report.files),
        errors=report.errors,
    )
