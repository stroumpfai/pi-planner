from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.common import UtcDatetime

PIEventColor = Literal["blue", "green", "orange", "red", "purple", "gray"]

EVENT_DESCRIPTION_MAX = 500


def _blank_to_none(v: str | None) -> str | None:
    if v is None:
        return None
    v = v.strip()
    return v or None


class PIEventCreate(BaseModel):
    name: str = Field(..., max_length=100)
    event_date: date
    color: PIEventColor = "blue"
    description: str | None = Field(None, max_length=EVENT_DESCRIPTION_MAX)

    _description = field_validator("description")(_blank_to_none)


class PIEventUpdate(BaseModel):
    """PATCH: only the fields sent change. ``description`` null or blank clears it."""

    name: str | None = Field(None, max_length=100)
    event_date: date | None = None
    color: PIEventColor | None = None
    description: str | None = Field(None, max_length=EVENT_DESCRIPTION_MAX)

    _description = field_validator("description")(_blank_to_none)


class PIEventResponse(BaseModel):
    system_id: str
    pi_id: str
    name: str
    event_date: date
    color: PIEventColor
    description: str | None
    created_at: UtcDatetime
    modified_at: UtcDatetime

    model_config = {"from_attributes": True}
