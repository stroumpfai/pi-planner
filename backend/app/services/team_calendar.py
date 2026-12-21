"""The projects a team serves, and the sprint calendar they make together (§7.0.1).

**The calendar is made of the sprints of the projects served at each date**
(ADR 0020). There is no anchor any more: a team that ends one project and
continues with another keeps a calendar across the handover, because the
sprints after it come from the project served then. Projects served at the
same time keep aligned sprints (§6.8), so which of them a column comes from does
not matter. Where two candidates still overlap, the project served first wins
the column and the other is left out rather than counted twice.

A team with no project has no calendar, and the report says so with an empty
column list rather than inventing months.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.pi import PI
from app.models.project import Project
from app.models.sprint import Sprint
from app.models.team import TeamProject, TeamProjectAllocation
from app.schemas.team_capacity import CapacitySprint, DateSpan
from app.services.allocation_timeline import Assignment, change_dates
from app.services.assignment_scope import assignment_from_row
from app.services.clock import utc_today
from app.services.sprint_available import team_value

# A PI with no start date sorts after every dated one rather than before: an
# undated PI is unplaced, and putting it first would push the sprints people are
# actually looking at off the right-hand edge.
_UNDATED = date.max


@dataclass(frozen=True)
class Served:
    """One project a team serves: the timeline's view of it, and how its budget is made.

    A preview builds these by hand to compute a change that is not saved yet, so
    nothing here may need the stored row.
    """

    assignment: Assignment
    project: Project
    available_source: str
    units_per_pd: float


async def load_assignments(db: AsyncSession, team_id: str) -> list[tuple[TeamProject, Project]]:
    """This team's assignments with their allocation history, in period order.

    Ordered by the start of the period (since ever first), then by when the
    assignment was made — the order the Projects tab lists them in, and the
    priority a project has for a calendar column.
    """
    result = await db.execute(
        select(TeamProject, Project)
        .join(Project, Project.system_id == TeamProject.project_id)
        .where(TeamProject.team_id == team_id)
        .options(selectinload(TeamProject.allocations).selectinload(TeamProjectAllocation.members))
    )
    rows = [(assignment, project) for assignment, project in result.all()]
    rows.sort(key=lambda pair: (pair[0].active_from or date.min, pair[0].created_at))
    return rows


def served_from(rows: Sequence[tuple[TeamProject, Project]]) -> list[Served]:
    return [
        Served(
            assignment=assignment_from_row(row),
            project=project,
            available_source=row.available_source,
            units_per_pd=row.units_per_pd,
        )
        for row, project in rows
    ]


async def load_served(db: AsyncSession, team_id: str) -> list[Served]:
    return served_from(await load_assignments(db, team_id))


async def load_calendar(
    db: AsyncSession,
    served: Sequence[Served],
    window_from: date | None = None,
    window_to: date | None = None,
) -> list[CapacitySprint]:
    """The team's sprints, in time order, as the Capacity view's columns.

    A dated sprint is a candidate when its project is served on at least one of
    its days. An **undated sprint keeps its column** when no window is asked
    for — it is part of the calendar and reads "—" — but only from the first
    project still served today, so a finished project's unplanned PIs do not
    linger. Once a window is given undated sprints drop out, because a sprint
    with no dates cannot be said to fall inside one.
    """
    if not served:
        return []
    priority = {s.project.system_id: index for index, s in enumerate(served)}
    by_project = {s.project.system_id: s for s in served}
    result = await db.execute(
        select(Sprint, PI)
        .join(PI, PI.system_id == Sprint.pi_id)
        .where(PI.project_id.in_(list(priority)))
    )
    rows = list(result.all())

    dated: list[tuple[Sprint, PI]] = []
    undated: list[tuple[Sprint, PI]] = []
    for sprint, pi in rows:
        if sprint.start_date is None or sprint.end_date is None:
            undated.append((sprint, pi))
        elif by_project[pi.project_id].assignment.overlaps(sprint.start_date, sprint.end_date):
            dated.append((sprint, pi))

    dated.sort(key=lambda pair: (pair[0].start_date, priority[pair[1].project_id]))
    # A sprint overlapping a column another project already holds is that
    # column again (aligned, §6.8) or a misfit; either way it is not counted
    # twice. Overlaps inside one project are its own business and stay.
    chosen: list[tuple[Sprint, PI]] = []
    for sprint, pi in dated:
        assert sprint.start_date is not None and sprint.end_date is not None
        if any(
            other_pi.project_id != pi.project_id
            and other.start_date is not None
            and other.end_date is not None
            and sprint.start_date <= other.end_date
            and other.start_date <= sprint.end_date
            for other, other_pi in chosen
        ):
            continue
        chosen.append((sprint, pi))

    today = utc_today()
    current = next(
        (
            s.project.system_id
            for s in served
            if s.assignment.active_to is None or s.assignment.active_to >= today
        ),
        None,
    )
    loose = sorted(
        ((sprint, pi) for sprint, pi in undated if pi.project_id == current),
        key=lambda pair: (
            pair[1].start_date or _UNDATED,
            pair[1].name,
            pair[0].sprint_index if pair[0].sprint_index is not None else 0,
        ),
    )

    columns: list[CapacitySprint] = []
    for sprint, pi in [*chosen, *loose]:
        computable = sprint.start_date is not None and sprint.end_date is not None
        if (window_from or window_to) and not computable:
            continue
        if computable:
            assert sprint.start_date is not None and sprint.end_date is not None
            if window_to is not None and sprint.start_date > window_to:
                continue
            if window_from is not None and sprint.end_date < window_from:
                continue
        number = (sprint.sprint_index if sprint.sprint_index is not None else 0) + 1
        columns.append(
            CapacitySprint(
                sprint_id=sprint.system_id,
                pi_id=pi.system_id,
                pi_name=pi.name,
                pi_state=pi.state,
                sprint_number=number,
                label=f"{pi.name}.{number}",
                start_date=sprint.start_date,
                end_date=sprint.end_date,
                computable=computable,
                # What this team gives the sprint, not the sprint's total (ADR 0028).
                available=team_value(sprint, by_project[pi.project_id].assignment.system_id),
            )
        )
    return columns


def unserved_spans(served: Sequence[Served], columns: Sequence[CapacitySprint]) -> list[DateSpan]:
    """The spans inside the calendar where the team serves no project at all."""
    dated = [c for c in columns if c.start_date is not None and c.end_date is not None]
    if not dated:
        return []
    start = min(c.start_date for c in dated if c.start_date is not None)
    end = max(c.end_date for c in dated if c.end_date is not None)
    assignments = [s.assignment for s in served]
    cuts = [d for d in change_dates(assignments) if start < d <= end]
    spans: list[DateSpan] = []
    piece_start = start
    for piece_end in [*(c - timedelta(days=1) for c in cuts), end]:
        if not any(a.active_on(piece_start) for a in assignments):
            if spans and spans[-1].end_date + timedelta(days=1) == piece_start:
                spans[-1] = DateSpan(start_date=spans[-1].start_date, end_date=piece_end)
            else:
                spans.append(DateSpan(start_date=piece_start, end_date=piece_end))
        piece_start = piece_end + timedelta(days=1)
    return spans


async def load_sprint_spans(db: AsyncSession, team_id: str) -> tuple[tuple[date, date], ...]:
    """The team calendar's dated sprints, for meetings that follow sprints (ADR 0013)."""
    columns = await load_calendar(db, await load_served(db, team_id))
    return tuple(
        (c.start_date, c.end_date)
        for c in columns
        if c.start_date is not None and c.end_date is not None
    )
