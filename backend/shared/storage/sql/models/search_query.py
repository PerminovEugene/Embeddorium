from __future__ import annotations

import uuid
from datetime import datetime
from typing import Optional

from sqlalchemy import (
    Boolean,
    DateTime,
    Text,
    text as sql_text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from backend.shared.storage.sql.models.base import Base


class SearchQueryORM(Base):
    """A reusable Search Query (table renamed from ``search_inputs`` in 036)."""

    __tablename__ = "search_queries"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    text: Mapped[str] = mapped_column(Text, nullable=False)
    # Optional human name, independent of `text` so a query can be renamed
    # without changing what it asks.
    label: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # True for deliberately saved, reusable queries; False for the ad-hoc text
    # of a one-off search launch (including every row migrated from
    # search_inputs, which were all created implicitly).
    is_saved: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=sql_text("false")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=sql_text("now()"),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=sql_text("now()"),
    )
