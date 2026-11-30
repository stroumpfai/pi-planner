from __future__ import annotations

from collections.abc import Mapping
from datetime import date, datetime
from typing import TYPE_CHECKING, Any, Literal, get_args
from uuid import uuid4

from sqlalchemy import Date, ForeignKey, Index, Text, func, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

if TYPE_CHECKING:
    from app.models.pi import PI

# The colours an event can take. The board, the PNG export and the dashboard map
# each to its shades. The API schema takes this literal, so the frontend's
# generated type follows it; mcp_server/tools/pi_events.py holds a copy that its
# contract test checks.
PIEventColor = Literal["blue", "green", "orange", "red", "purple", "gray"]
EVENT_COLORS: tuple[str, ...] = get_args(PIEventColor)
DEFAULT_EVENT_COLOR: PIEventColor = "blue"

# Events used to have a type, whose only visible effect was a colour. Data from
# before colours (old snapshots and project exports) keeps the look it had.
LEGACY_TYPE_COLORS: dict[str, str] = {
    "release": "green",
    "milestone": "blue",
    "deadline": "red",
    "pilot": "purple",
    "go_no_go": "orange",
    "other": "gray",
}


def event_color_from(data: Mapping[str, Any]) -> str:
    """The colour of a serialized event: its own, else its retired type's, else the default."""
    color = data.get("color")
    if color in EVENT_COLORS:
        return str(color)
    return LEGACY_TYPE_COLORS.get(str(data.get("event_type")), DEFAULT_EVENT_COLOR)


class PIEvent(Base):
    __tablename__ = "pi_events"

    system_id: Mapped[str] = mapped_column(Text, primary_key=True, default=lambda: str(uuid4()))
    pi_id: Mapped[str] = mapped_column(Text, ForeignKey("pis.system_id", ondelete="CASCADE"), nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    event_date: Mapped[date] = mapped_column(Date, nullable=False)
    color: Mapped[str] = mapped_column(
        Text, nullable=False, default=DEFAULT_EVENT_COLOR, server_default=text(f"'{DEFAULT_EVENT_COLOR}'")
    )
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(default=func.now())
    modified_at: Mapped[datetime] = mapped_column(default=func.now(), onupdate=func.now())

    pi: Mapped[PI] = relationship("PI", back_populates="events")

    __table_args__ = (Index("idx_pi_events_pi_id", "pi_id"),)
