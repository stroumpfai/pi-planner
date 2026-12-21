"""A sprint's Available, per team and in total (ADR 0028, plan-multi-team.md D5).

On a project a team serves, each team gives each sprint a number of its own —
typed for a `manual` team, pushed for a `factor` one — and the sprint's
``available`` is their sum. **This module is the only place that writes a team's
row, and it rewrites the total with it**, so the two cannot drift.

A team with no row for a sprint gives it 0: rows are written when there is a
value, not for every pair. A project no team serves has no rows at all and its
total is typed, as it always was.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import datetime, timezone

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.pi import PI
from app.models.sprint import Sprint, SprintTeamAvailable
from app.models.team import TeamProject
from app.services.clock import utc_today


def team_value(sprint: Sprint, team_project_id: str) -> int:
    """What the assignment gives the sprint; 0 without a row."""
    return next(
        (row.available for row in sprint.team_rows if row.team_project_id == team_project_id), 0
    )


def team_pushed_at(sprint: Sprint, team_project_id: str) -> datetime | None:
    return next(
        (row.pushed_at for row in sprint.team_rows if row.team_project_id == team_project_id), None
    )


def last_pushed_at(sprint: Sprint) -> datetime | None:
    """When any team last pushed into the sprint; None when none ever did."""
    pushed = [row.pushed_at for row in sprint.team_rows if row.pushed_at is not None]
    return max(pushed) if pushed else None


async def set_team_available(
    db: AsyncSession,
    sprint: Sprint,
    team_project_id: str,
    available: int,
    pushed_at: datetime | None,
) -> None:
    """Write one team's value for a sprint, and the sprint's total. Does not commit."""
    await db.refresh(sprint, attribute_names=["team_rows"])
    row = next((r for r in sprint.team_rows if r.team_project_id == team_project_id), None)
    if row is None:
        sprint.team_rows.append(
            SprintTeamAvailable(
                team_project_id=team_project_id, available=available, pushed_at=pushed_at
            )
        )
    else:
        row.available = available
        row.pushed_at = pushed_at
    sprint.available = sum(r.available for r in sprint.team_rows)
    sprint.modified_at = datetime.now(timezone.utc)


async def project_sprints(db: AsyncSession, project_id: str) -> list[Sprint]:
    rows = await db.execute(
        select(Sprint).join(PI, PI.system_id == Sprint.pi_id).where(PI.project_id == project_id)
    )
    return list(rows.scalars().all())


async def adopt_totals(db: AsyncSession, assignment: TeamProject) -> None:
    """Give a project's first team what its sprints hold: nothing moves on the board.

    Until a team serves it a project types its totals. The first team assigned
    takes them over as its own rows, never-pushed; a later team starts with none
    (D5). Does not commit.
    """
    for sprint in await project_sprints(db, assignment.project_id):
        if sprint.available:
            sprint.team_rows.append(
                SprintTeamAvailable(
                    team_project_id=assignment.system_id, available=sprint.available,
                    pushed_at=None,
                )
            )


async def forget_assignment(db: AsyncSession, assignment: TeamProject, others_remain: bool) -> None:
    """Drop an assignment's rows, as the assignment goes. Does not commit.

    With other teams still serving the project its sprints lose what this team
    gave, and their totals fall. When it was the last team the totals stay as
    they stand — the project is back to a hand-typed budget (plan Q3). A closed
    PI keeps the totals it was closed with either way: its rows go, as they must
    with the assignment, and its total then stands above their sum.
    """
    rows = await db.execute(
        select(Sprint, PI.state)
        .join(PI, PI.system_id == Sprint.pi_id)
        .where(PI.project_id == assignment.project_id)
    )
    for sprint, pi_state in rows.all():
        sprint.team_rows = [
            row for row in sprint.team_rows if row.team_project_id != assignment.system_id
        ]
        if others_remain and pi_state != "closed":
            sprint.available = sum(row.available for row in sprint.team_rows)
    # Any row the loop did not see — there should be none — goes too; the foreign
    # key is the backstop (ADR 0022).
    await db.flush()
    await db.execute(
        delete(SprintTeamAvailable).where(
            SprintTeamAvailable.team_project_id == assignment.system_id
        )
    )


async def zero_outside_period(db: AsyncSession, assignment: TeamProject) -> int:
    """Write 0 where the team gives a sprint something but no longer serves it (D7).

    A sprint wholly outside the assignment's period gets nothing from the team:
    with a handover, the old team's number would otherwise sit in the total next
    to the new team's. Only dated sprints of draft and in-progress PIs — a
    closed PI keeps the numbers it was closed with — and only those that have
    not ended: a sprint that is over keeps the budget it ran on. A ``manual``
    team is left alone altogether, as the push leaves it: its numbers were
    typed, and are taken back by hand. Returns how many sprints were written.
    Does not commit.
    """
    if assignment.available_source == "manual":
        return 0
    today = utc_today()
    rows = await db.execute(
        select(Sprint)
        .join(PI, PI.system_id == Sprint.pi_id)
        .where(PI.project_id == assignment.project_id, PI.state.in_(("draft", "in_progress")))
    )
    written = 0
    for sprint in rows.scalars().all():
        if sprint.start_date is None or sprint.end_date is None or sprint.end_date < today:
            continue
        outside = (
            (assignment.active_from is not None and sprint.end_date < assignment.active_from)
            or (assignment.active_to is not None and sprint.start_date > assignment.active_to)
        )
        if outside and team_value(sprint, assignment.system_id):
            await set_team_available(db, sprint, assignment.system_id, 0, None)
            written += 1
    return written


def restore_team_rows(
    payload_rows: Iterable[dict[str, object]] | None,
    total: int,
    assignment_of_team: dict[str, str],
    fallback_assignment_id: str | None,
) -> tuple[list[SprintTeamAvailable], int, int]:
    """A serialized sprint's rows, for the teams still serving the project.

    Returns (rows, the sprint's total, how many rows were dropped). A payload
    with no rows — from before they existed, or taken while no team served the
    project — gives its whole value to *fallback_assignment_id* —
    the default team, or the project's first — as the migration did. A project
    no team serves keeps the typed total and gets no rows.
    """
    if not assignment_of_team:
        return [], total, 0
    payload_rows = list(payload_rows or [])
    if not payload_rows:
        if fallback_assignment_id is None or not total:
            return [], total if fallback_assignment_id is None else 0, 0
        return (
            [SprintTeamAvailable(
                team_project_id=fallback_assignment_id, available=total, pushed_at=None
            )],
            total,
            0,
        )
    rows: list[SprintTeamAvailable] = []
    dropped = 0
    for item in payload_rows:
        assignment_id = assignment_of_team.get(str(item.get("team_id")))
        if assignment_id is None:
            dropped += 1
            continue
        pushed = item.get("pushed_at")
        rows.append(SprintTeamAvailable(
            team_project_id=assignment_id,
            available=int(str(item.get("available") or 0)),
            pushed_at=datetime.fromisoformat(pushed) if isinstance(pushed, str) else None,
        ))
    return rows, sum(row.available for row in rows), dropped
