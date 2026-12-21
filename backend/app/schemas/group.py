from __future__ import annotations

from pydantic import BaseModel, Field

from app.schemas.common import UtcDatetime


class GroupCreate(BaseModel):
    name: str = Field(..., max_length=100)
    feature_system_id: str
    # A group is made of stories: it is never created empty. One story placed on
    # its own gets an implicit group from the placement routes instead.
    pbi_ids: list[str] = Field(..., min_length=1)
    sprint_index: int | None = Field(None, ge=0)
    order_index: int | None = None
    is_implicit: bool = False
    story_system_id: str | None = None


class GroupUpdate(BaseModel):
    name: str | None = Field(None, max_length=100)
    sprint_index: int | None = Field(None, ge=0)
    order_index: int | None = None


class GroupResponse(BaseModel):
    system_id: str
    swimline_id: str
    feature_system_id: str
    name: str
    sprint_index: int | None
    order_index: int | None
    is_implicit: bool
    story_system_id: str | None
    created_at: UtcDatetime
    modified_at: UtcDatetime

    model_config = {"from_attributes": True}


class UnscheduledGroup(BaseModel):
    """A group that landed past its PI's last sprint and was made unscheduled.

    It stays in its swimlane with its stories; only its sprint is cleared
    (plan-sprint-cadence.md, D7). ``sprint_number`` is the 1-based sprint it had.
    """

    system_id: str
    name: str
    sprint_number: int


class PlaceStoryRequest(BaseModel):
    sprint_index: int = Field(..., ge=0)


class PlaceStoryResponse(BaseModel):
    story: PBIResponse
    group: GroupResponse


from app.schemas.pbi import PBIResponse  # noqa: E402 — avoid circular import at module level

PlaceStoryResponse.model_rebuild()
