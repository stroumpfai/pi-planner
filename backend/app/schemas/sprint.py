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


class TeamAvailableUpdate(BaseModel):
    """A `manual` team's budget for one sprint, in the project's effort unit."""

    available: int = Field(..., ge=0)


class SprintTeamAvailableResponse(BaseModel):
    """What one serving team gives a sprint, and how much of the sprint's load is its own."""

    team_id: str
    team_name: str
    color: str
    available: int
    # How the value is produced: `manual` is typed here, `factor` is pushed.
    available_source: str
    # When this team's push last wrote it; null means typed, or never pushed.
    pushed_at: UtcDatetime | None = None
    # The effort placed in the sprint that this team owns (ADR 0027).
    load: float = 0


class SprintResponse(BaseModel):
    system_id: str
    pi_id: str
    sprint_index: int | None
    # The sprint's budget: the sum of ``team_available`` on a project teams
    # serve, a typed number on one they do not (ADR 0028).
    available: int
    # When any team's push last wrote into the sprint; null means never. Each
    # team's own time is in ``team_available``.
    available_pushed_at: UtcDatetime | None = None
    # One entry per team assigned to the project, oldest assignment first; a
    # team that gives the sprint nothing is listed with 0. Empty when no team
    # serves the project.
    team_available: list[SprintTeamAvailableResponse] = []
    # Effort placed in the sprint that no team owns: counted in ``effort``, in
    # no team's ``load``.
    unowned_load: float = 0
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
