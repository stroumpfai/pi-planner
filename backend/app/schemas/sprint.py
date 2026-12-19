from datetime import date

from pydantic import BaseModel, Field

from app.schemas.common import IterationPath, UtcDatetime
from app.schemas.group import UnscheduledGroup


class SprintUpdate(BaseModel):
    # ge=0, not gt=0: a sprint spanning a shutdown genuinely has no budget.
    available: int | None = Field(None, ge=0)
    start_date: date | None = None
    end_date: date | None = None
    iteration_path: IterationPath = None


class SprintResponse(BaseModel):
    system_id: str
    pi_id: str
    sprint_index: int | None
    available: int
    # When a team push last wrote ``available``; null means never pushed. The
    # sprint header needs it because the number alone cannot say where it came
    # from — 14 pts typed and 14 pts derived read identically (teams.md §6.6).
    available_pushed_at: UtcDatetime | None = None
    effort: float = 0
    start_date: date | None
    end_date: date | None
    iteration_path: str | None = None
    created_at: UtcDatetime
    modified_at: UtcDatetime

    model_config = {"from_attributes": True}


class SprintRemovalGroup(BaseModel):
    """A group in the sprint about to be removed: it would become unscheduled."""

    system_id: str
    name: str
    feature_system_id: str
    feature_id: int | None
    feature_title: str
    effort: float


class SprintRemovalPreview(BaseModel):
    """What removing a PI's last sprint would do, before it is done (ADR 0019's rule).

    ``removable`` is false when the removal would be refused, and ``reason`` says
    why: the PI is not a draft, or this is its only sprint.
    """

    sprint_id: str
    sprint_number: int
    removable: bool
    reason: str | None = None
    groups: list[SprintRemovalGroup]


class SprintRemovalResult(BaseModel):
    removed_sprint_number: int
    sprint_count: int
    unscheduled_groups: list[UnscheduledGroup]
