"""Cross-feature building blocks shared by the routers under ``backend/server``."""

from backend.server.common.pagination import (
    DEFAULT_LIMIT,
    MAX_LIMIT,
    Page,
    PageParams,
    page_params,
    paginate,
)

__all__ = [
    "DEFAULT_LIMIT",
    "MAX_LIMIT",
    "Page",
    "PageParams",
    "page_params",
    "paginate",
]
