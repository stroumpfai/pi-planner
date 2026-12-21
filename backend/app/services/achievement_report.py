"""The Achievement grid, assembled (spec/team-achievement.md §5.3, §6.3).

This module loads rows and assembles the §5.3 grid; where each point lands is
decided in `services/achievement.py`, which is pure and unit-tested. The columns,
the calendar and every PD figure come from the capacity report itself
(`build_report`), so the Capacity and Achievement views can never disagree on
which sprints exist or how many person-days a project was given.

Both the grid route and the §6.3 velocity suggestion read the report built here,
so the suggestion can never be computed a second way.

Cost is bounded by construction: a fixed number of queries per request, each
over every assigned project at once (`IN (...)`), never one per item or sprint.
"""

from collections import defaultdict
from datetime import date

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.feature import Feature
from app.models.group import Group
from app.models.pbi import PBI
from app.models.pi import PI
from app.models.project_state import ProjectState
from app.models.sprint import Sprint
from app.models.swimline import Swimline
from app.models.team import Team
from app.schemas.pbi import PBIItemType
from app.schemas.team_achievement import (
    ProjectAchievementRow,
    ProjectVelocityResponse,
    TeamAchievementResponse,
    TeamAchievementTotals,
    VelocitySprint,
)
from app.schemas.team_capacity import CapacitySprint
from app.services.achievement import (
    AchievedSplit,
    CalendarSprint,
    CompletedItem,
    ProjectSprint,
    ProjectTotalsInput,
    achieved_split_per_column,
    achievement_per_column,
    effort_split_per_column,
    measured_per_column,
    rolling_forecast,
    team_totals,
    unmeasured,
)
from app.services.clock import utc_today
from app.services.completion import DONE_CATEGORY
from app.services.ownership import default_teams, effective_owner
from app.services.project_state import state_item_type_for_pbi
from app.services.team_capacity_report import build_report

_ITEM_TYPES: tuple[PBIItemType, PBIItemType] = ("story", "bug")


def _calendar(columns: list[CapacitySprint]) -> list[CalendarSprint]:
    return [
        CalendarSprint(sprint_id=c.sprint_id, start_date=c.start_date, end_date=c.end_date)
        for c in columns
    ]


async def _done_lists(db: AsyncSession, project_ids: list[str]) -> dict[str, set[str]]:
    """Per project, the item types ("story"/"bug") whose State List has a done entry."""
    result = await db.execute(
        select(ProjectState.project_id, ProjectState.item_type)
        .where(
            ProjectState.project_id.in_(project_ids),
            ProjectState.category == DONE_CATEGORY,
            ProjectState.item_type.in_(_ITEM_TYPES),
        )
        .distinct()
    )
    lists: dict[str, set[str]] = defaultdict(set)
    for project_id, item_type in result.all():
        lists[project_id].add(item_type)
    return lists


async def _done_items(
    db: AsyncSession, project_ids: list[str], team_id: str | None = None
) -> dict[str, list[CompletedItem]]:
    """Per project, every story and bug in a done-category State, dated or not.

    With *team_id*, only the items that team owns: its own, its features', and
    the unowned ones of the projects it is the default team of (ADR 0027).
    Without, every item — the project's own figures.

    Columns rather than ORM rows: ``PBI.state`` is a selectin relationship, and
    loading entities would fetch every State a second time for nothing.
    """
    defaults = await default_teams(db, project_ids) if team_id is not None else {}
    result = await db.execute(
        select(
            PBI.project_id,
            PBI.system_id,
            PBI.user_id,
            PBI.title,
            PBI.item_type,
            PBI.effort,
            PBI.completed_on,
            PBI.committed,
            PBI.team_id,
            Feature.team_id.label("feature_team_id"),
            ProjectState.item_type.label("list_type"),
        )
        .join(ProjectState, ProjectState.system_id == PBI.state_id)
        .join(Feature, Feature.system_id == PBI.parent_feature_system_id)
        .where(PBI.project_id.in_(project_ids), ProjectState.category == DONE_CATEGORY)
    )
    items: dict[str, list[CompletedItem]] = defaultdict(list)
    for row in result.all():
        if team_id is not None and team_id != effective_owner(
            row.team_id, row.feature_team_id, defaults.get(row.project_id)
        ):
            continue
        # An item holds a State from its own list by construction; a mismatch
        # would be corrupt data, and a bug's State must not measure a story.
        if row.list_type != state_item_type_for_pbi(row.item_type):
            continue
        items[row.project_id].append(
            CompletedItem(
                system_id=row.system_id,
                user_id=row.user_id,
                title=row.title,
                item_type=state_item_type_for_pbi(row.item_type),
                effort=row.effort,
                completed_on=row.completed_on,
                # As the placed split: only a story counts as committed (forecast §3.2).
                committed=bool(row.committed) and row.item_type == "story",
            )
        )
    return items


async def _project_sprints(
    db: AsyncSession, project_ids: list[str], team_id: str | None = None
) -> dict[str, list[ProjectSprint]]:
    """Per project, every sprint with the effort placed in it, whatever the State.

    With *team_id*, only the effort that team owns (see ``_done_items``).

    Placement is ``Group.sprint_index`` within a swimlane of the sprint's PI —
    the same join `services/effort.py` uses for the board's own load figures.
    Stories and bugs both count in the effort; only stories flagged ``committed``
    count as committed, so a bug is always uncommitted (forecast §3.2).
    """
    committed_effort = case(
        ((PBI.committed.is_(True)) & (PBI.item_type == "story"), PBI.effort), else_=0
    )
    owner = func.coalesce(PBI.team_id, Feature.team_id)
    placed_rows = await db.execute(
        select(
            PI.project_id,
            Swimline.pi_id,
            Group.sprint_index,
            owner.label("owner"),
            func.coalesce(func.sum(PBI.effort), 0).label("effort"),
            func.coalesce(func.sum(committed_effort), 0).label("committed"),
        )
        .join(Group, PBI.group_id == Group.system_id)
        .join(Feature, Feature.system_id == PBI.parent_feature_system_id)
        .join(Swimline, Group.swimline_id == Swimline.system_id)
        .join(PI, PI.system_id == Swimline.pi_id)
        .where(PI.project_id.in_(project_ids), PBI.effort.is_not(None))
        .group_by(PI.project_id, Swimline.pi_id, Group.sprint_index, owner)
    )
    defaults = await default_teams(db, project_ids) if team_id is not None else {}
    placed: dict[tuple[str, int], tuple[float, float]] = {}
    for row in placed_rows.all():
        if row.sprint_index is None:
            continue
        if team_id is not None and team_id != (row.owner or defaults.get(row.project_id)):
            continue
        effort, committed = placed.get((row.pi_id, row.sprint_index), (0.0, 0.0))
        placed[(row.pi_id, row.sprint_index)] = (
            effort + float(row.effort), committed + float(row.committed)
        )

    sprint_rows = await db.execute(
        select(Sprint, PI.project_id)
        .join(PI, PI.system_id == Sprint.pi_id)
        .where(PI.project_id.in_(project_ids))
    )
    sprints: dict[str, list[ProjectSprint]] = defaultdict(list)
    for sprint, project_id in sprint_rows.all():
        effort, committed = 0.0, 0.0
        if sprint.sprint_index is not None:
            effort, committed = placed.get((sprint.pi_id, sprint.sprint_index), (0.0, 0.0))
        sprints[project_id].append(
            ProjectSprint(
                sprint_id=sprint.system_id,
                start_date=sprint.start_date,
                end_date=sprint.end_date,
                placed_effort=effort,
                committed_effort=committed,
            )
        )
    return sprints


def _pick[T](values: list[T], shown: list[int | None], missing: T) -> list[T]:
    """The full-calendar ``values`` at the shown columns, in their order."""
    return [values[index] if index is not None else missing for index in shown]


async def build_achievement_report(
    db: AsyncSession,
    team: Team,
    window_from: date | None = None,
    window_to: date | None = None,
) -> TeamAchievementResponse:
    """The whole §5.3 grid for ``team``, optionally narrowed to a date window.

    Attribution runs over the team's **full** calendar even when a window is
    given, so narrowing the window never moves a point between columns or into
    "outside the calendar"; it only hides columns.
    """
    report = await build_report(db, team, window_from=window_from, window_to=window_to)
    columns = _calendar(report.sprints)
    # The forecast's averages reach back past the first shown column, and
    # attribution needs the whole calendar: both read the unwindowed report.
    full = report
    if report.has_projects and (window_from or window_to):
        full = await build_report(db, team)
    calendar = _calendar(full.sprints)
    full_position = {column.sprint_id: index for index, column in enumerate(calendar)}
    shown = [full_position.get(column.sprint_id) for column in columns]
    full_pd = {row.project_id: row.person_days for row in full.projects}
    today = utc_today()

    project_ids = [p.project_id for p in report.projects]
    done_lists: dict[str, set[str]] = {}
    done_items: dict[str, list[CompletedItem]] = {}
    project_sprints: dict[str, list[ProjectSprint]] = {}
    if project_ids:
        done_lists = await _done_lists(db, project_ids)
        # A team's figures count its own items (ADR 0027): what it achieved, and
        # what was planned for it, on each project it serves.
        done_items = await _done_items(db, project_ids, team.system_id)
        project_sprints = await _project_sprints(db, project_ids, team.system_id)

    rows: list[ProjectAchievementRow] = []
    totals_input: list[ProjectTotalsInput] = []
    for capacity in report.projects:
        measured = done_lists.get(capacity.project_id, set())
        without_done: list[PBIItemType] = [t for t in _ITEM_TYPES if t not in measured]
        items = [i for i in done_items.get(capacity.project_id, []) if i.item_type in measured]
        if measured:
            achievement = achievement_per_column(columns, calendar, items)
            full_achieved = (
                achievement.achieved
                if full is report
                else achievement_per_column(calendar, calendar, items).achieved
            )
        else:
            achievement = unmeasured(columns, done_undated_count=0)
            full_achieved = [None for _ in calendar]
        in_pd_total = capacity.available_source != "manual"
        split = effort_split_per_column(columns, project_sprints.get(capacity.project_id, []))
        full_capacity = full_pd.get(capacity.project_id, [None for _ in calendar])
        measured_flags = measured_per_column(calendar, full_achieved, today)
        forecast = rolling_forecast(
            full_capacity, full_achieved, measured_flags, team.forecast_sprints
        )

        rows.append(
            ProjectAchievementRow(
                project_id=capacity.project_id,
                name=capacity.name,
                effort_unit=capacity.effort_unit,
                share_pct=capacity.share_pct,
                share_days=capacity.share_days,
                remaining=capacity.remaining,
                shares_shown=capacity.shares_shown,
                available_source=capacity.available_source,
                units_per_pd=capacity.units_per_pd,
                in_pd_total=in_pd_total,
                effort=split.effort,
                committed=split.committed,
                uncommitted=split.uncommitted,
                achieved=achievement.achieved,
                pd_given=capacity.person_days,
                measured=_pick(measured_flags, shown, False),
                avg_capacity=_pick(forecast.avg_capacity, shown, None),
                avg_velocity=_pick(forecast.avg_velocity, shown, None),
                planning_factor=_pick(forecast.planning_factor, shown, None),
                predicted_velocity=_pick(forecast.predicted_velocity, shown, None),
                outside_calendar_points=achievement.outside_calendar_points,
                done_undated_count=achievement.done_undated_count,
                item_types_without_done_state=without_done,
            )
        )
        totals_input.append(
            ProjectTotalsInput(
                in_pd_total=in_pd_total,
                units_per_pd=capacity.units_per_pd,
                achieved=achievement.achieved,
                effort=split.effort,
            )
        )

    available_pd = [cell.person_days if cell is not None else None for cell in report.team]
    totals = team_totals(totals_input, available_pd)
    return TeamAchievementResponse(
        team_id=team.system_id,
        has_projects=report.has_projects,
        sprints=report.sprints,
        projects=rows,
        forecast_sprints=team.forecast_sprints,
        team=TeamAchievementTotals(
            achieved_pd=totals.achieved_pd,
            available_pd=totals.available_pd,
            effort_pd=totals.effort_pd,
            realised_of_effort=totals.realised_of_effort,
            realised=totals.realised,
        ),
    )


def project_velocity(
    report: TeamAchievementResponse, project_id: str, sprints: int
) -> ProjectVelocityResponse | None:
    """The §6.3 suggestion for one project, read off an unwindowed ``report``.

    None when the team does not serve ``project_id``. A column is usable when it
    is dated, its PI is ``closed``, and the project both measured something
    (achieved non-null — so a project with no done State never qualifies) and was
    given PD (> 0). The latest ``sprints`` usable columns are kept, oldest first.

    The closed test reads the *column's* PI, from whichever project the team
    calendar took the column: aligned PIs of the other projects served then
    share its dates (teams.md §6.8), so its PI state stands for the window.
    """
    row = next((p for p in report.projects if p.project_id == project_id), None)
    if row is None:
        return None

    usable: list[VelocitySprint] = []
    for column, achieved, pd_given in zip(
        report.sprints, row.achieved, row.pd_given, strict=True
    ):
        if not column.computable or column.pi_state != "closed":
            continue
        if achieved is None or pd_given is None or pd_given <= 0:
            continue
        assert column.start_date is not None and column.end_date is not None
        usable.append(
            VelocitySprint(
                label=column.label,
                start_date=column.start_date,
                end_date=column.end_date,
                achieved=achieved,
                pd_given=pd_given,
            )
        )
    usable.sort(key=lambda s: (s.start_date, s.end_date))
    chosen = usable[-sprints:]

    measured: float | None = None
    if chosen:
        # A ratio of sums, not a mean of ratios: each sprint weighs by its PD.
        measured = sum(s.achieved for s in chosen) / sum(s.pd_given for s in chosen)
    return ProjectVelocityResponse(
        project_id=row.project_id,
        effort_unit=row.effort_unit,
        units_per_pd=row.units_per_pd,
        sprints_requested=sprints,
        sprints=chosen,
        velocity=measured,
    )


async def project_achieved_split(
    db: AsyncSession,
    project_id: str,
    columns: list[CalendarSprint],
    calendar: list[CalendarSprint],
    team_id: str | None = None,
) -> AchievedSplit:
    """Achieved per column for one project, split committed / uncommitted.

    The whole project's, or with *team_id* the part that team owns. Measured as
    the grid measures it: only the item types whose State List has a done entry
    count, and a project with none reads None in every column.
    """
    measured = (await _done_lists(db, [project_id])).get(project_id, set())
    if not measured:
        nothing: list[float | None] = [None for _ in columns]
        return AchievedSplit(achieved=nothing, committed=list(nothing), uncommitted=list(nothing))
    items = [
        i for i in (await _done_items(db, [project_id], team_id)).get(project_id, [])
        if i.item_type in measured
    ]
    return achieved_split_per_column(columns, calendar, items)
