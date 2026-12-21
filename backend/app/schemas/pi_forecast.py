"""What the PI forecast modal reads (spec/pi-plan-baseline.md §2, Part 2 step 3).

Every per-sprint list is positional over ``sprints``. **Null, never zero,**
wherever a figure is unknown: a sprint with nothing placed has no plan, a sprint
not yet closed has no Achieved, a sprint the team does not serve has no figures.
"""

from datetime import date
from typing import Literal

from pydantic import BaseModel

from app.schemas.common import UtcDatetime


class PIForecastSprint(BaseModel):
    sprint_id: str
    # 1-based, as the board labels its sprints.
    sprint_number: int
    label: str
    start_date: date | None
    end_date: date | None
    # closed: its last day is past. running: today is inside it. future: otherwise,
    # and always for an undated sprint.
    status: Literal["closed", "running", "future"]


class PIForecastAchieved(BaseModel):
    """A closed sprint's Achieved; each null when the project measures nothing."""

    achieved: float | None
    # Stories flagged committed; a bug never is.
    committed: float | None
    uncommitted: float | None


class PIForecastTeamSprint(BaseModel):
    """What one team gives the project in one sprint."""

    share_pct: int
    share_days: float | None = None
    # The team's remaining capacity rather than a share (teams.md §6.3.4).
    remaining: bool = False
    available_pd: float | None
    # The predicted velocity, in the project's effort unit.
    forecast: float | None


class PIForecastBasis(BaseModel):
    """The averages the forecast of the PI's first open sprint stands on.

    Read off the sprint before it; once every sprint is closed, the last one's.
    """

    avg_capacity: float | None
    avg_velocity: float | None
    # avg_velocity ÷ avg_capacity, in the project's effort unit per PD.
    planning_factor: float | None


class PIForecastTeam(BaseModel):
    team_id: str
    team_name: str
    # The team's forecast window (Edit team): how many sprints the averages cover.
    forecast_sprints: int
    live: list[PIForecastTeamSprint | None]
    basis: PIForecastBasis | None
    # The team's own part of the project's ``plan`` and ``achieved``: the items
    # it owns (ADR 0027). The teams' parts and ``unowned_plan`` add up to the
    # project's.
    plan: list[float | None] = []
    achieved: list[PIForecastAchieved | None] = []


class PIPlanBaselineTeam(BaseModel):
    """A team as it was saved; its name is the one it had then."""

    team_id: str
    team_name: str
    sprints: list[PIForecastTeamSprint | None]
    # The effort placed for the team when the plan was saved. Empty for a plan
    # saved before items had owners: the team's part was not recorded then.
    plan: list[float | None] = []


class PIPlanBaselineResponse(BaseModel):
    saved_at: UtcDatetime
    saved_by: str | None
    trigger: Literal["pi_started", "resaved"]
    plan: list[float | None]
    teams: list[PIPlanBaselineTeam]
    # Sprints added to, or removed from, the PI since the plan was saved
    # (plan-sprint-cadence.md, D3): an added one reads null in ``plan``, a removed
    # one is gone from it, and the modal says so rather than leave a gap unexplained.
    sprints_added: int = 0
    sprints_removed: int = 0


class PIForecastResponse(BaseModel):
    pi_id: str
    project_id: str
    pi_state: str
    effort_unit: str
    # The project's last applied CSV import: how current the Done block is.
    last_csv_import_at: UtcDatetime | None
    sprints: list[PIForecastSprint]
    # Effort placed per sprint, live.
    plan: list[float | None]
    # Null for a sprint that is not closed.
    achieved: list[PIForecastAchieved | None]
    # One per team serving the project, by name.
    teams: list[PIForecastTeam]
    # Effort placed that no team owns — no owner, and no default team to take it.
    unowned_plan: list[float | None] = []
    # The latest saved plan, or null when the PI was never saved.
    baseline: PIPlanBaselineResponse | None
