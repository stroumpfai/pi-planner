"""The PI forecast and the saved PI plan (spec/pi-plan-baseline.md).

One PI's sprints, three blocks of figures:

- **Forecast**, live, per serving team: the share the project gets, its Available
  PD and the predicted velocity. Read off the Achievement report of the team
  serving the project, so the two views can never disagree. No team: no entry.
- **Plan**, live, at project level: the effort placed in each sprint. A sprint
  with nothing placed reads None, not 0: an empty board has no plan (§2.2).
- **Achieved**, live, at project level, split committed / uncommitted, and None
  for a sprint that is not closed (§2.2).

Plan and Achieved are the board's own figures, so they are computed with or
without a team, over the project's own calendar (every sprint of every PI of
the project). Sprints of the projects one team serves are aligned (teams.md
§6.8), so that calendar attributes a date to the same sprint the team calendar
would.

`save_pi_plan` freezes the plan and the forecast into the PI's baseline, with a
project snapshot for the item-level comparison to come (§6).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timezone
from typing import Any, Literal

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.pi import PI
from app.models.pi_plan_baseline import PIPlanBaseline
from app.models.project import Project
from app.models.project_snapshot import ProjectSnapshot
from app.models.sprint import Sprint
from app.models.team import Team, TeamProject
from app.models.user import User
from app.schemas.team_achievement import ProjectAchievementRow
from app.schemas.team_capacity import CapacitySprint, ShareShown
from app.services.achievement import CalendarSprint
from app.services.achievement_report import build_achievement_report, project_achieved_split
from app.services.clock import utc_today
from app.services.date_format import fmt_date
from app.services.effort import sprint_efforts_for_pi
from app.services.snapshot import take_snapshot

SprintStatus = Literal["closed", "running", "future"]
PlanTrigger = Literal["pi_started", "resaved"]


@dataclass(frozen=True)
class AchievedFigures:
    """A closed sprint's Achieved, and its committed and uncommitted parts.

    Each is None when the project measures nothing (no done State).
    """

    achieved: float | None
    committed: float | None
    uncommitted: float | None


@dataclass(frozen=True)
class SprintForecast:
    """One sprint of the PI, with its project-level figures."""

    sprint_id: str
    sprint_number: int
    label: str
    start_date: date | None
    end_date: date | None
    status: SprintStatus
    # Effort placed in the sprint; None when nothing is.
    plan: float | None
    # None while the sprint is not closed.
    achieved: AchievedFigures | None


@dataclass(frozen=True)
class TeamSprintFigures:
    """What one team gives the project in one sprint."""

    share_pct: int
    share_days: float | None
    remaining: bool
    available_pd: float | None
    forecast: float | None


@dataclass(frozen=True)
class TeamForecast:
    team_id: str
    team_name: str
    # Positional over the PI's sprints; None where the team calendar has no sprint
    # for it, or the team does not serve the project then.
    sprints: list[TeamSprintFigures | None]


@dataclass(frozen=True)
class PIForecast:
    pi_id: str
    project_id: str
    effort_unit: str
    sprints: list[SprintForecast]
    # One entry per team serving the project: none or one today (§8).
    teams: list[TeamForecast]


def sprint_status(start: date | None, end: date | None, today: date) -> SprintStatus:
    """Closed once its last day is past; running while today is inside it.

    An undated sprint is never closed, so it is counted as future.
    """
    if end is not None and end < today:
        return "closed"
    if start is not None and end is not None and start <= today <= end:
        return "running"
    return "future"


def _share_on(shares: list[ShareShown], day: date | None) -> ShareShown | None:
    """The share in force on ``day``: the latest one starting on or before it."""
    if day is None or not shares:
        return None
    current: ShareShown | None = None
    for share in shares:
        if share.from_date <= day:
            current = share
    return current if current is not None else shares[0]


def _column_index(sprint: Sprint, columns: list[CapacitySprint]) -> int | None:
    """The team calendar column of a PI sprint: its own, else one on the same dates.

    The team calendar takes each date's sprint from one of the projects served
    then; sprints of those projects share dates (teams.md §6.8).
    """
    for index, column in enumerate(columns):
        if column.sprint_id == sprint.system_id:
            return index
    if sprint.start_date is None or sprint.end_date is None:
        return None
    for index, column in enumerate(columns):
        if column.start_date == sprint.start_date and column.end_date == sprint.end_date:
            return index
    return None


def _team_figures(
    row: ProjectAchievementRow, columns: list[CapacitySprint], sprints: list[Sprint]
) -> list[TeamSprintFigures | None]:
    figures: list[TeamSprintFigures | None] = []
    for sprint in sprints:
        index = _column_index(sprint, columns)
        share = _share_on(row.shares_shown, sprint.start_date)
        if index is None or share is None or row.pd_given[index] is None:
            figures.append(None)
            continue
        figures.append(
            TeamSprintFigures(
                share_pct=share.share_pct,
                share_days=share.share_days,
                remaining=share.remaining,
                available_pd=row.pd_given[index],
                forecast=row.predicted_velocity[index],
            )
        )
    return figures


async def _serving_teams(db: AsyncSession, project_id: str) -> list[Team]:
    result = await db.execute(
        select(Team)
        .join(TeamProject, TeamProject.team_id == Team.system_id)
        .where(TeamProject.project_id == project_id)
        .order_by(Team.name)
    )
    return list(result.scalars().all())


async def _project_calendar(db: AsyncSession, project_id: str) -> list[CalendarSprint]:
    result = await db.execute(
        select(Sprint.system_id, Sprint.start_date, Sprint.end_date)
        .join(PI, PI.system_id == Sprint.pi_id)
        .where(PI.project_id == project_id)
        .order_by(Sprint.start_date, Sprint.sprint_index)
    )
    return [
        CalendarSprint(sprint_id=row.system_id, start_date=row.start_date, end_date=row.end_date)
        for row in result.all()
    ]


async def build_pi_forecast(db: AsyncSession, pi: PI) -> PIForecast:
    """The live figures of ``pi``'s sprints. A read; nothing is stored."""
    today = utc_today()
    project = await db.get(Project, pi.project_id)
    assert project is not None  # a PI's project_id is a foreign key
    sprints = list(
        (await db.execute(
            select(Sprint).where(Sprint.pi_id == pi.system_id).order_by(Sprint.sprint_index)
        )).scalars().all()
    )

    placed = await sprint_efforts_for_pi(db, pi.system_id)
    columns = [
        CalendarSprint(sprint_id=s.system_id, start_date=s.start_date, end_date=s.end_date)
        for s in sprints
    ]
    split = await project_achieved_split(
        db, pi.project_id, columns, await _project_calendar(db, pi.project_id)
    )

    rows: list[SprintForecast] = []
    for index, sprint in enumerate(sprints):
        number = (sprint.sprint_index if sprint.sprint_index is not None else index) + 1
        status = sprint_status(sprint.start_date, sprint.end_date, today)
        achieved = None
        if status == "closed":
            achieved = AchievedFigures(
                achieved=split.achieved[index],
                committed=split.committed[index],
                uncommitted=split.uncommitted[index],
            )
        rows.append(
            SprintForecast(
                sprint_id=sprint.system_id,
                sprint_number=number,
                label=f"Sprint {number}",
                start_date=sprint.start_date,
                end_date=sprint.end_date,
                status=status,
                plan=placed.get(sprint.sprint_index) if sprint.sprint_index is not None else None,
                achieved=achieved,
            )
        )

    teams: list[TeamForecast] = []
    for team in await _serving_teams(db, pi.project_id):
        report = await build_achievement_report(db, team)
        row = next((p for p in report.projects if p.project_id == pi.project_id), None)
        figures: list[TeamSprintFigures | None] = (
            _team_figures(row, report.sprints, sprints) if row is not None
            else [None for _ in sprints]
        )
        teams.append(TeamForecast(team_id=team.system_id, team_name=team.name, sprints=figures))

    return PIForecast(
        pi_id=pi.system_id,
        project_id=pi.project_id,
        effort_unit=project.effort_unit,
        sprints=rows,
        teams=teams,
    )


def _plan_json(forecast: PIForecast) -> list[dict[str, Any]]:
    return [{"sprint_id": s.sprint_id, "effort": s.plan} for s in forecast.sprints]


def _teams_json(forecast: PIForecast) -> list[dict[str, Any]]:
    """Per team, the figures of the sprints it covers; an uncovered sprint is left out."""
    return [
        {
            "team_id": team.team_id,
            "team_name": team.team_name,
            "sprints": [
                {
                    "sprint_id": sprint.sprint_id,
                    "share_pct": figures.share_pct,
                    "share_days": figures.share_days,
                    "remaining": figures.remaining,
                    "available_pd": figures.available_pd,
                    "forecast": figures.forecast,
                }
                for sprint, figures in zip(forecast.sprints, team.sprints, strict=True)
                if figures is not None
            ],
        }
        for team in forecast.teams
    ]


async def save_pi_plan(
    db: AsyncSession, pi: PI, user: User, trigger: PlanTrigger
) -> PIPlanBaseline:
    """Save ``pi``'s plan and forecast as they stand, replacing any earlier save.

    Takes a project snapshot for the item-level plan (§6); a re-save deletes the
    snapshot it replaces. Flushes but does not commit: the caller's transaction
    holds the save together with whatever caused it (the PI's start).
    """
    forecast = await build_pi_forecast(db, pi)
    project = await db.get(Project, pi.project_id)
    assert project is not None
    snapshot = await take_snapshot(
        db, project, f"{pi.name} plan · {fmt_date(utc_today())}", user.username
    )

    baseline = (await db.execute(
        select(PIPlanBaseline).where(PIPlanBaseline.pi_id == pi.system_id)
    )).scalar_one_or_none()
    replaced_snapshot_id: str | None = None
    if baseline is None:
        baseline = PIPlanBaseline(pi_id=pi.system_id, snapshot_id=snapshot.system_id)
        db.add(baseline)
    else:
        replaced_snapshot_id = baseline.snapshot_id
        baseline.snapshot_id = snapshot.system_id
    baseline.saved_at = datetime.now(timezone.utc)
    baseline.saved_by = user.username
    baseline.trigger = trigger
    baseline.plan = _plan_json(forecast)
    baseline.teams = _teams_json(forecast)
    await db.flush()

    if replaced_snapshot_id is not None and replaced_snapshot_id != snapshot.system_id:
        await db.execute(
            delete(ProjectSnapshot).where(ProjectSnapshot.system_id == replaced_snapshot_id)
        )
        await db.flush()
    return baseline
