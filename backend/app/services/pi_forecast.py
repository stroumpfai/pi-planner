"""The PI forecast and the saved PI plan (spec/pi-plan-baseline.md).

One PI's sprints, three blocks of figures:

- **Forecast**, live, per serving team: the share the project gets, its Available
  PD and the predicted velocity. Read off the Achievement report of the team
  serving the project, so the two views can never disagree. No team: no entry.
- **Plan**, live, at project level: the effort placed in each sprint. A sprint
  with nothing placed reads None, not 0: an empty board has no plan (§2.2).
- **Achieved**, live, at project level, split committed / uncommitted, and None
  for a sprint that is not closed (§2.2).

Each team also carries its own part of Plan and Achieved — the items it owns
(ADR 0027) — and what no team owns is the project's ``unowned_plan``. The parts
add up to the project's figures.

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

from app.models.activity_log import ActorType
from app.models.pi import PI
from app.models.pi_plan_baseline import PIPlanBaseline
from app.models.project import Project
from app.models.project_snapshot import ProjectSnapshot
from app.models.sprint import Sprint
from app.models.team import Team, TeamProject
from app.models.user import User
from app.schemas.pi_forecast import (
    PIForecastAchieved,
    PIForecastBasis,
    PIForecastResponse,
    PIForecastSprint,
    PIForecastTeam,
    PIForecastTeamSprint,
    PIPlanBaselineResponse,
    PIPlanBaselineTeam,
)
from app.schemas.team_achievement import ProjectAchievementRow
from app.schemas.team_capacity import CapacitySprint, ShareShown
from app.services.achievement import CalendarSprint
from app.services.achievement_report import build_achievement_report, project_achieved_split
from app.services.activity import log_activity
from app.services.clock import utc_today
from app.services.date_format import fmt_date
from app.services.effort import sprint_efforts_for_pi, sprint_owner_efforts
from app.services.events import broadcaster
from app.services.ownership import default_team_id
from app.services.snapshot import take_snapshot

PLAN_SAVED_EVENT = "pi:plan_saved"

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
class ForecastBasis:
    """What the next forecast stands on: the averages of the sprint before it.

    A sprint's forecast is its PD × the planning factor of the sprint before
    (forecast §3.5), so the basis of the PI's first open sprint is read off the
    team calendar column just before it.
    """

    avg_capacity: float | None
    avg_velocity: float | None
    planning_factor: float | None


@dataclass(frozen=True)
class TeamForecast:
    team_id: str
    team_name: str
    # The team's forecast window: how many sprints the averages cover.
    forecast_sprints: int
    # Positional over the PI's sprints; None where the team calendar has no sprint
    # for it, or the team does not serve the project then.
    sprints: list[TeamSprintFigures | None]
    basis: ForecastBasis | None = None
    # The team's own part of each sprint's plan and Achieved (ADR 0027),
    # positional over the PI's sprints like the project's.
    plan: tuple[float | None, ...] = ()
    achieved: tuple[AchievedFigures | None, ...] = ()


@dataclass(frozen=True)
class PIForecast:
    pi_id: str
    project_id: str
    effort_unit: str
    sprints: list[SprintForecast]
    # One entry per team serving the project.
    teams: list[TeamForecast]
    # Effort placed that no team owns, per sprint; None where there is none.
    unowned_plan: tuple[float | None, ...] = ()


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


def _basis(
    row: ProjectAchievementRow,
    columns: list[CapacitySprint],
    sprints: list[Sprint],
    statuses: list[SprintStatus],
) -> ForecastBasis | None:
    """The averages behind the forecast of the PI's first sprint that is not closed.

    Once every sprint is closed, the last one's own averages. None when the team
    calendar cannot place that sprint, or it opens the calendar.
    """
    open_at = next((i for i, status in enumerate(statuses) if status != "closed"), None)
    target = sprints[open_at] if open_at is not None else (sprints[-1] if sprints else None)
    if target is None:
        return None
    index = _column_index(target, columns)
    if index is None:
        return None
    if open_at is not None:
        index -= 1
    if index < 0:
        return None
    return ForecastBasis(
        avg_capacity=row.avg_capacity[index],
        avg_velocity=row.avg_velocity[index],
        planning_factor=row.planning_factor[index],
    )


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
    serving = await _serving_teams(db, pi.project_id)
    served_by = {team.system_id for team in serving}
    default = await default_team_id(db, pi.project_id)
    # Each sprint's plan by owner; an owner that is no team of the project counts
    # as none, so the parts always add up to ``placed``.
    owned: dict[tuple[int, str | None], float] = {}
    for (sprint_index, owner), effort in (await sprint_owner_efforts(db, pi.system_id)).items():
        key = (sprint_index, (owner if owner in served_by else None) or default)
        owned[key] = owned.get(key, 0.0) + effort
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

    statuses = [r.status for r in rows]
    project_calendar = await _project_calendar(db, pi.project_id)
    teams: list[TeamForecast] = []
    for team in serving:
        team_split = await project_achieved_split(
            db, pi.project_id, columns, project_calendar, team.system_id
        )
        report = await build_achievement_report(db, team)
        row = next((p for p in report.projects if p.project_id == pi.project_id), None)
        figures: list[TeamSprintFigures | None] = (
            _team_figures(row, report.sprints, sprints) if row is not None
            else [None for _ in sprints]
        )
        basis = (
            _basis(row, report.sprints, sprints, statuses)
            if row is not None else None
        )
        teams.append(TeamForecast(
            team_id=team.system_id, team_name=team.name,
            forecast_sprints=team.forecast_sprints, sprints=figures, basis=basis,
            plan=tuple(
                owned.get((s.sprint_index, team.system_id)) if s.sprint_index is not None else None
                for s in sprints
            ),
            achieved=tuple(
                AchievedFigures(
                    achieved=team_split.achieved[index],
                    committed=team_split.committed[index],
                    uncommitted=team_split.uncommitted[index],
                ) if status == "closed" else None
                for index, status in enumerate(statuses)
            ),
        ))

    return PIForecast(
        pi_id=pi.system_id,
        project_id=pi.project_id,
        effort_unit=project.effort_unit,
        sprints=rows,
        teams=teams,
        unowned_plan=tuple(
            owned.get((s.sprint_index, None)) if s.sprint_index is not None else None
            for s in sprints
        ),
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
            # The team's part of the plan (ADR 0027); a sprint with nothing of
            # its own is left out, like an uncovered one above.
            "plan": [
                {"sprint_id": sprint.sprint_id, "effort": effort}
                for sprint, effort in zip(forecast.sprints, team.plan, strict=True)
                if effort is not None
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


async def announce_plan_saved(db: AsyncSession, pi: PI, user: User, trigger: PlanTrigger) -> None:
    """After the commit: the activity log entry and the event the modal refetches on."""
    await log_activity(
        db,
        actor_type=ActorType.human,
        actor_username=user.username,
        action="pi.plan_saved",
        resource_type="pi",
        resource_id=pi.system_id,
        project_id=pi.project_id,
        details={"name": pi.name, "trigger": trigger},
    )
    await broadcaster.broadcast(
        pi.project_id, PLAN_SAVED_EVENT, {"system_id": pi.system_id, "trigger": trigger}
    )


def _team_sprint(figures: dict[str, Any] | TeamSprintFigures | None) -> PIForecastTeamSprint | None:
    if figures is None:
        return None
    if isinstance(figures, TeamSprintFigures):
        return PIForecastTeamSprint(
            share_pct=figures.share_pct,
            share_days=figures.share_days,
            remaining=figures.remaining,
            available_pd=figures.available_pd,
            forecast=figures.forecast,
        )
    return PIForecastTeamSprint.model_validate(figures)


def _baseline_response(
    baseline: PIPlanBaseline, sprint_ids: list[str]
) -> PIPlanBaselineResponse:
    """The saved plan laid over today's sprints, by ``sprint_id``.

    A saved sprint that no longer exists is dropped; a sprint added since reads
    null, as does a sprint the team did not serve when the plan was saved.
    """
    plan = {entry["sprint_id"]: entry.get("effort") for entry in baseline.plan}
    teams = []
    for team in baseline.teams:
        saved = {entry["sprint_id"]: entry for entry in team.get("sprints", [])}
        # Absent from a plan saved before items had owners (ADR 0024, ADR 0027).
        team_plan = (
            {entry["sprint_id"]: entry.get("effort") for entry in team["plan"]}
            if "plan" in team else None
        )
        teams.append(
            PIPlanBaselineTeam(
                team_id=team["team_id"],
                team_name=team["team_name"],
                sprints=[_team_sprint(saved.get(sprint_id)) for sprint_id in sprint_ids],
                plan=(
                    [team_plan.get(sprint_id) for sprint_id in sprint_ids]
                    if team_plan is not None else []
                ),
            )
        )
    today = set(sprint_ids)
    return PIPlanBaselineResponse(
        saved_at=baseline.saved_at,
        saved_by=baseline.saved_by,
        trigger="resaved" if baseline.trigger == "resaved" else "pi_started",
        plan=[plan.get(sprint_id) for sprint_id in sprint_ids],
        teams=teams,
        sprints_added=len(today - plan.keys()),
        sprints_removed=len(plan.keys() - today),
    )


async def pi_forecast_response(db: AsyncSession, pi: PI) -> PIForecastResponse:
    """The modal's whole read: the live figures and the saved plan."""
    forecast = await build_pi_forecast(db, pi)
    project = await db.get(Project, pi.project_id)
    assert project is not None
    baseline = (await db.execute(
        select(PIPlanBaseline).where(PIPlanBaseline.pi_id == pi.system_id)
    )).scalar_one_or_none()
    sprint_ids = [s.sprint_id for s in forecast.sprints]
    return PIForecastResponse(
        pi_id=pi.system_id,
        project_id=pi.project_id,
        pi_state=pi.state,
        effort_unit=forecast.effort_unit,
        last_csv_import_at=project.last_csv_import_at,
        sprints=[
            PIForecastSprint(
                sprint_id=s.sprint_id,
                sprint_number=s.sprint_number,
                label=s.label,
                start_date=s.start_date,
                end_date=s.end_date,
                status=s.status,
            )
            for s in forecast.sprints
        ],
        plan=[s.plan for s in forecast.sprints],
        achieved=[
            PIForecastAchieved(
                achieved=s.achieved.achieved,
                committed=s.achieved.committed,
                uncommitted=s.achieved.uncommitted,
            ) if s.achieved is not None else None
            for s in forecast.sprints
        ],
        teams=[
            PIForecastTeam(
                team_id=t.team_id,
                team_name=t.team_name,
                forecast_sprints=t.forecast_sprints,
                live=[_team_sprint(f) for f in t.sprints],
                basis=PIForecastBasis(
                    avg_capacity=t.basis.avg_capacity,
                    avg_velocity=t.basis.avg_velocity,
                    planning_factor=t.basis.planning_factor,
                ) if t.basis is not None else None,
                plan=list(t.plan),
                achieved=[
                    PIForecastAchieved(
                        achieved=a.achieved, committed=a.committed, uncommitted=a.uncommitted,
                    ) if a is not None else None
                    for a in t.achieved
                ],
            )
            for t in forecast.teams
        ],
        unowned_plan=list(forecast.unowned_plan),
        baseline=_baseline_response(baseline, sprint_ids) if baseline is not None else None,
    )
