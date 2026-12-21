from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, Field, field_validator
from pydantic.functional_validators import AfterValidator

from app.schemas.common import UtcDatetime

PBILocation = Literal["backlog", "pi"]
PBIItemType = Literal["story", "bug"]

EFFORT_VALUES: tuple[float, ...] = (0, 0.5, 1, 2, 3, 5, 8, 13, 21)


def _validate_effort(v: float | None) -> float | None:
    if v is not None and v not in EFFORT_VALUES:
        raise ValueError(f'must be one of {list(EFFORT_VALUES)}')
    return v


ValidEffort = Annotated[float | None, AfterValidator(_validate_effort)]


class PBICreate(BaseModel):
    title: str = Field(..., max_length=255)
    description: str | None = Field(None, max_length=2000)
    effort: ValidEffort = None
    id: int | None = Field(None, ge=1, le=999999)
    parent_feature_system_id: str
    item_type: PBIItemType = "story"
    # An entry in the State List matching item_type; absent or null means no State.
    state_id: str | None = None
    # The owning team — one assigned to the project. Absent or null: the parent
    # feature's team, then the project's default team (ADR 0027).
    team_id: str | None = None


class PBIUpdate(BaseModel):
    title: str | None = Field(None, max_length=255)
    description: str | None = Field(None, max_length=2000)
    effort: ValidEffort = None
    id: int | None = Field(None, ge=1, le=999999)
    item_type: PBIItemType | None = None
    location: PBILocation | None = None
    pi_id: str | None = None
    swimlane_id: str | None = None
    group_id: str | None = None
    # An entry in the State List matching the PBI's type. Explicit null clears it.
    state_id: str | None = None
    # The owning team; explicit null goes back to the feature's. Refused on an item
    # with an area path, whose team comes from the rules (409 OWNER_FROM_AREA_PATH).
    team_id: str | None = None
    # Correct the completion date by hand. Only accepted while the item holds a
    # done-category State (422 NOT_COMPLETED otherwise); explicit null is refused
    # the same way, since leaving the done State is what clears it.
    completed_on: date | None = None


class PBIResponse(BaseModel):
    system_id: str
    id: int | None = Field(None, validation_alias="user_id")
    parent_feature_system_id: str
    title: str
    description: str | None
    effort: float | None
    item_type: PBIItemType
    location: str
    pi_id: str | None
    swimlane_id: str | None
    group_id: str | None
    state_id: str | None = None
    state: str | None = None  # the State's value, resolved for display
    completed_on: date | None = None
    # From Azure DevOps, written only by the CSV import.
    area_path: str | None = None
    # The item's own team. Null: it counts for its feature's team, then for the
    # project's default team (ADR 0027).
    team_id: str | None = None
    team_name: str | None = None
    committed: bool = False
    state_changed_on: date | None = None
    project_id: str
    created_at: UtcDatetime
    modified_at: UtcDatetime

    model_config = {"from_attributes": True, "populate_by_name": True}

    @field_validator("state", mode="before")
    @classmethod
    def unwrap_state_value(cls, v: object) -> str | None:
        """Accept either the ProjectState relationship object or a plain string."""
        if v is None or isinstance(v, str):
            return v
        return str(getattr(v, "value", None) or "") or None
